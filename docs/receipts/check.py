"""Reconcile a redacted snapshot of three Quorate rehearsals. No network access."""
import csv
import hashlib
import re
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PLAYERS = [f"P{i:02}" for i in range(1, 11)]
FILES = {
    "observations.csv": "0cbf78a0e94184c3e2e1831456c150aef1367be4878751c1d0a8ca39658341e9",
    "balances.csv": "b84effea800a7438db376fe0e02c81e778fe647b77396b07cd1d85293795b259",
}
ENDPOINTS = {
    "held": ("Inflight", "Received"),
    "paid": ("Success", "Paid"),
    "released": ("Failed", "Cancelled"),
}


def require(condition, why):
    if not condition:
        raise ValueError(why)


def units(s):
    require(re.fullmatch(r"(0|[1-9][0-9]*)[.][0-9]{2}", s), "Invalid test CKB amount")
    return int(s.replace(".", ""))


def money(n):
    return f"{n // 100}.{n % 100:02}"


def read(name):
    with (ROOT / name).open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def terminals():
    pairs = defaultdict(list)
    for row in read("observations.csv"):
        ref = row["ref"]
        require(re.fullmatch("T[0-9]{3}", ref), "Missing reference")
        require(row["fixture"] in ("A0", "A", "B"), ref + " unknown fixture")
        require((row["sender"], row["receiver"]) == ENDPOINTS[row["status"]], ref + " endpoint mismatch")
        require(units(row["fee"]) == 0 and units(row["amount"]) > 0, ref + " unexpected fee or principal")
        pairs[ref].append(row)
    require(len(pairs) == 81, "Expected 81 distinct transfers")
    end = []
    for ref, pair in pairs.items():
        require(len(pair) == 2, ref + " missing or duplicate observation")
        a, b = pair
        require(a["status"] == "held" and b["status"] in ("paid", "released"), ref + " unresolved hold")
        require(all(a[k] == b[k] for k in ("from", "to", "amount", "kind", "fixture")), ref + " changed terms")
        times = [datetime.fromisoformat(r["verified"].replace("Z", "+00:00")) for r in pair]
        require(times[0] <= times[1], ref + " reversed observations")
        end.append(b)
    return sorted(end, key=lambda r: r["verified"])


def balances():
    book = {}
    for row in read("balances.csv"):
        key = row["fixture"], row["phase"], row["player"]
        require(key not in book and units(row["in_flight_test_ckb"]) == 0, "Duplicate or unsettled snapshot")
        book[key] = (units(row["player_test_ckb"]), units(row["venue_test_ckb"]))
    require(len(book) == 70, "Expected 70 snapshots")
    return book


def compare(book, run, phase, player, cost):
    a, v = book[run, "start", player]
    require((a - cost, v + cost) == book[run, phase, player], f"{run} {player} {phase} balance mismatch")


def reconcile(book, run, rows):
    deposits = {p: [] for p in PLAYERS}
    refunds = []
    collected = released = repaid = 0
    for row in rows:
        amount = units(row["amount"])
        if row["kind"] == "hold":
            require(row["to"] == "V" and not refunds, "Invalid collection order")
            deposits[row["from"]].append((amount, row["status"]))
            if row["status"] == "paid":
                collected += amount
            else:
                released += amount
        else:
            require(run == "B" and row["kind"] == "refund" and row["from"] == "V", "Unexpected return")
            require(row["status"] == "paid" and amount == 180, "Return not paid in full")
            refunds.append(row["to"])
            repaid += amount
    require(sorted(refunds) == (PLAYERS[:8] if run == "B" else []), "Wrong refund recipients")
    for i, p in enumerate(PLAYERS):
        tiers = [] if run == "A0" and i == 9 else [720]
        if i < (8 if run == "B" else 7):
            tiers.extend([80, 100])
        expected = [(x, "paid" if run == "B" or (run == "A" and x == 720) else "released") for x in tiers]
        require(sorted(deposits[p]) == sorted(expected), f"{run} {p} price or release mismatch")
        debit = sum(x for x, status in deposits[p] if status == "paid")
        if run == "B":
            compare(book, run, "after-three-returns", p, debit - 180 * refunds[:3].count(p))
        cost = debit - 180 * refunds.count(p)
        require(cost == (0 if run == "A0" else 720), f"{run} {p} incorrect final cost")
        compare(book, run, "end", p, cost)
    require(collected - repaid == (0 if run == "A0" else 7200), "Incorrect venue total")
    print(f"{run:<4} {len(rows):>5} {money(collected):>12} {money(released):>11} {money(repaid):>11} {money(collected - repaid):>12}")


def main():
    rows, book = terminals(), balances()
    print("15 Dec 2026   |   Controlled replay   |   test CKB")
    print("Run   Legs    Collected    Released      Repaid    Venue net")
    for name in ("A0", "A", "B"):
        reconcile(book, name, [r for r in rows if r["fixture"] == name])
    for before, after in (("B", "A"), ("A", "A0")):
        for p in PLAYERS:
            require(book[before, "end", p] == book[after, "start", p], "Broken balance continuity")
    for name, expected in FILES.items():
        require(hashlib.sha256((ROOT / name).read_bytes()).hexdigest() == expected, name + " differs from export")
    print("PASS   81 transfers reconciled to 70 recorded balance snapshots.")
    print("Offline accounting check only. No network, identity or booking verification.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, csv.Error) as e:
        sys.exit(f"INCOMPLETE   {e}")
