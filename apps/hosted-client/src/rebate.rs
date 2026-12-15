use super::*;
use ckb_types::packed::OutPoint;
use fiber_json_types::{
    ChannelState, CkbInvoiceStatus as Status, GetInvoiceResult, InvoiceResult, ListChannelsResult,
    SettleInvoiceResult,
};
use fiber_lsp_sdk::{ChainVerifier, CommitmentReference, PaymentAuthorization, RecoveryRecord};
use fiber_types::{CkbInvoice, Currency, HashAlgorithm};
use sha2::{Digest, Sha256};
use std::time::Duration;

pub const REBATE: u128 = 180_000_000;
const HOUR: u64 = 3_600_000;

#[derive(Serialize, Deserialize)]
struct Claim {
    name: String,
    created: u64,
    channel: Hash256,
    secret: Hash256,
    before: u128,
    baseline: CommitmentReference,
    invoice: Option<String>,
    release: Option<CommitmentReference>,
    receipt: Option<Value>,
}
impl Claim {
    fn payment_hash(&self) -> Hash256 {
        HashAlgorithm::Sha256.hash(self.secret.as_ref()).into()
    }
    fn authorization(&self) -> PaymentAuthorization {
        PaymentAuthorization {
            payment_hash: self.payment_hash(),
            hash_algorithm: HashAlgorithm::Sha256,
            inbound: true,
            amount: REBATE,
            expires_at_ms: self.created + HOUR,
            min_tlc_expiry_delta_ms: 16 * HOUR,
            max_tlc_expiry_ms: self.created + 14 * 24 * HOUR,
        }
    }
    fn params(&self) -> Value {
        json!({
            "currency":"Fibt", "amount": format!("0x{REBATE:x}"),
            "payment_hash":hash(self.payment_hash()), "hash_algorithm":"sha256",
            "expiry":format!("0x{:x}",HOUR/1000), "final_expiry_delta":format!("0x{:x}",24*HOUR),
            "allow_mpp":false, "allow_trampoline_routing":true
        })
    }
    fn address(&self) -> Result<&str> {
        self.invoice
            .as_deref()
            .ok_or_else(|| anyhow!("invoice has not been verified"))
    }
    fn validate_invoice(&self, address: &str, wallet: &Wallet) -> Result<()> {
        ensure!(
            address.len() < 32768
                && address.starts_with("fibt")
                && self.invoice.as_deref().is_none_or(|s| s == address),
            "unexpected invoice"
        );
        let invoice: CkbInvoice = address
            .parse()
            .map_err(|_| anyhow!("malformed Fiber invoice"))?;
        invoice
            .check_signature()
            .map_err(|_| anyhow!("invalid invoice signature"))?;
        let payee = wallet.payee.ok_or_else(|| anyhow!("unregistered wallet"))?;
        ensure!(
            invoice.data.attrs.len() == 6
                && invoice.currency == Currency::Fibt
                && invoice.amount() == Some(REBATE)
                && *invoice.payment_hash() == self.payment_hash()
                && invoice.payee_pub_key() == Some(&payee)
                && invoice.recover_payee_pub_key()? == payee
                && invoice.trampoline_route_hint() == Some(&wallet.trampoline)
                && invoice.hash_algorithm() == Some(&HashAlgorithm::Sha256)
                && invoice.allow_trampoline_routing()
                && !invoice.allow_mpp()
                && invoice.udt_type_script().is_none()
                && invoice.expiry_time() == Some(&Duration::from_secs(3600))
                && invoice.final_tlc_minimum_expiry_delta() == Some(&(24 * HOUR))
                && u128::from(self.created).abs_diff(invoice.data.timestamp) <= 30_000,
            "invoice differs from authorized destination, hash, amount or terms"
        );
        Ok(())
    }
}

fn latest(records: &[RecoveryRecord], remote: bool) -> Result<&RecoveryRecord> {
    records
        .iter()
        .filter(|r| r.reference.for_remote == remote)
        .max_by_key(|r| r.reference.version)
        .ok_or_else(|| anyhow!("missing channel recovery history"))
}

fn stable(records: &[RecoveryRecord]) -> Result<&RecoveryRecord> {
    let local = latest(records, false)?;
    let remote = latest(records, true)?;
    let a = &local.settlement.data;
    let b = &remote.settlement.data;
    ensure!(
        local.complete_signature.is_some()
            && a.tlcs.is_empty()
            && b.tlcs.is_empty()
            && a.local_amount == b.local_amount
            && a.remote_amount == b.remote_amount,
        "channel histories have not settled"
    );
    Ok(local)
}

fn signed(mut proof: Value, receipt: &SecretKey) -> Result<Value> {
    let mut values = vec!["quorate.hosted.rebate.v1"];
    for key in [
        "claim",
        "amount",
        "tenant",
        "root",
        "payee",
        "trampoline",
        "channel",
        "hash",
        "invoice",
        "status",
        "before",
        "after",
        "version",
        "commitment",
        "recovery",
    ] {
        values.push(proof[key].as_str().unwrap_or(""));
    }
    let digest = Sha256::digest(serde_json::to_vec(&values)?);
    let signature = SECP256K1.sign_ecdsa(&secp256k1::Message::from_digest(digest.into()), receipt);
    proof["signature"] = json!(hex::encode(signature.serialize_compact()));
    Ok(proof)
}

impl Wallet {
    pub async fn ready(&self) -> Result<Value> {
        let signer = self.session.channel_signer(self.channel()?).await?;
        let records = signer.recovery_records().await?;
        let local = stable(&records)?;
        let balance = self.ready_balance(local).await?;
        let mut info = self.info();
        info["spendable"] = json!(balance.to_string());
        info["version"] = json!(local.reference.version.to_string());
        info["commitment"] = json!(hash(local.reference.tx_hash));
        info["channelReady"] = json!(true);
        Ok(info)
    }
    async fn ready_balance(&self, record: &RecoveryRecord) -> Result<u128> {
        let channel = self.channel()?;
        let list: ListChannelsResult = self
            .rpc
            .tenant(
                self.token()?,
                "list_channels",
                json!({"include_closed":false}),
            )
            .await?;
        let mut rows = list.channels.into_iter();
        let row = rows.next().ok_or_else(|| anyhow!("waiting for channel"))?;
        ensure!(
            rows.next().is_none()
                && row.channel_id.0 == *channel.as_ref()
                && !row.is_public
                && row.pubkey.0 == self.trampoline.serialize()
                && row.funding_udt_type_script.is_none()
                && !row.is_one_way
                && row.enabled
                && matches!(row.state, ChannelState::ChannelReady)
                && row.pending_tlcs.is_empty()
                && row.offered_tlc_balance == 0
                && row.received_tlc_balance == 0,
            "channel is not exclusively ready"
        );
        let (funding, reserve) = self.funding()?;
        let point = OutPoint::new(funding.calc_tx_hash(), 0);
        ensure!(
            row.channel_outpoint == Some(point.clone()),
            "wrong funding outpoint"
        );
        let cell = self.rpc.live_cell(&point).await?;
        ensure!(
            cell.data.is_empty() && Some(cell.output) == funding.raw().outputs().get(0),
            "funding cell changed"
        );
        let available = record
            .settlement
            .data
            .local_amount
            .checked_sub(u128::from(reserve))
            .ok_or_else(|| anyhow!("invalid reserve"))?;
        ensure!(
            available == row.local_balance,
            "channel balance does not match recovery state"
        );
        Ok(available)
    }

    fn envelope(&self, claim: &Claim) -> Result<Value> {
        ensure!(
            claim.channel == self.channel()?,
            "claim belongs to another channel"
        );
        let mut out = self.info();
        out["claim"] = json!(claim.name);
        out["amount"] = json!(REBATE.to_string());
        out["hash"] = json!(hash(claim.payment_hash()));
        out["invoice"] = json!(claim.address()?);
        out["status"] = json!("pending");
        Ok(out)
    }
    async fn query(&self, claim: &Claim) -> Result<GetInvoiceResult> {
        let result: GetInvoiceResult = self
            .rpc
            .tenant(
                self.token()?,
                "get_invoice",
                json!({"payment_hash":hash(claim.payment_hash())}),
            )
            .await?;
        claim.validate_invoice(&result.invoice_address, self)?;
        Ok(result)
    }

    pub async fn issue(&mut self, name: &str, amount: &str) -> Result<Value> {
        ensure!(
            !name.is_empty()
                && name.len() <= 64
                && name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
                && amount == REBATE.to_string(),
            "expected a single approved 1.80 test CKB claim"
        );
        let channel = self.channel()?;
        let signer = self.session.channel_signer(channel).await?;
        let mut claim = match self.local.load::<Claim>("claim")? {
            Some(claim) => {
                ensure!(
                    claim.name == name && claim.channel == channel,
                    "this wallet is dedicated to the original claim"
                );
                claim
            }
            None => {
                let records = signer.recovery_records().await?;
                let baseline = stable(&records)?;
                let before = self.ready_balance(baseline).await?;
                let claim = Claim {
                    name: name.into(),
                    channel,
                    created: now()?,
                    secret: random::<32>()?.into(),
                    before,
                    baseline: baseline.reference.clone(),
                    invoice: None,
                    release: None,
                    receipt: None,
                };
                self.local.save("claim", &claim)?;
                claim
            }
        };
        if let Some(receipt) = claim.receipt {
            return Ok(receipt);
        }
        ensure!(
            now()? < claim.created + HOUR,
            "existing attempt expired. Reconcile the outstanding claim"
        );
        signer
            .authorize_invoice(claim.authorization(), claim.secret)
            .await?;
        if claim.invoice.is_none() {
            let result = self
                .rpc
                .tenant::<InvoiceResult>(self.token()?, "new_invoice", claim.params())
                .await;
            let invoice = match result {
                Ok(result) => result.invoice_address,
                Err(_) => self.query(&claim).await?.invoice_address,
            };
            claim.validate_invoice(&invoice, self)?;
            claim.invoice = Some(invoice);
            self.local.save("claim", &claim)?;
        }
        ensure!(
            matches!(self.query(&claim).await?.status, Status::Open),
            "existing payment attempt in progress. Use recover"
        );
        signed(self.envelope(&claim)?, &self.receipt)
    }

    async fn received(&self, claim: &Claim) -> Result<Value> {
        let release = claim
            .release
            .as_ref()
            .ok_or_else(|| anyhow!("no local release authorization"))?;
        let signer = self.session.channel_signer(claim.channel).await?;
        let records = signer.recovery_records().await?;
        let local = stable(&records)?;
        let remote = latest(&records, true)?;
        let revoked = signer.revocation_records().await?;
        ensure!(
            release.version > claim.baseline.version
                && local.reference.version > release.version
                && !release.for_remote
                && records.iter().any(|r| r.reference == *release
                    && r.complete_signature.is_some()
                    && r.settlement
                        .data
                        .tlcs
                        .iter()
                        .any(|t| t.payment_hash == claim.payment_hash()
                            && t.payment_amount == REBATE))
                && records
                    .iter()
                    .filter(|r| r.reference.for_remote && r.reference != remote.reference)
                    .all(|r| revoked
                        .iter()
                        .any(|x| x.context.revoked == r.reference && x.signature.is_some())),
            "incomplete settlement or revocation history"
        );
        let after = self.ready_balance(local).await?;
        ensure!(
            after == claim.before + REBATE,
            "received amount differs from approved claim"
        );
        let recovery = Sha256::digest(serde_json::to_vec(&(
            claim.channel,
            claim.payment_hash(),
            release,
            &records,
            &revoked,
        ))?);
        let mut out = self.envelope(claim)?;
        out["status"] = json!("received");
        out["before"] = json!(claim.before.to_string());
        out["after"] = json!(after.to_string());
        out["version"] = json!(local.reference.version.to_string());
        out["commitment"] = json!(hash(local.reference.tx_hash));
        out["recovery"] = json!(hex::encode(recovery));
        signed(out, &self.receipt)
    }

    pub async fn recover(&mut self, name: &str) -> Result<Value> {
        let mut claim: Claim = self
            .local
            .load("claim")?
            .ok_or_else(|| anyhow!("no dedicated claim"))?;
        ensure!(
            claim.name == name && claim.channel == self.channel()?,
            "different claim or channel"
        );
        if let Some(receipt) = claim.receipt {
            return Ok(receipt);
        }
        if claim.invoice.is_none() {
            claim.invoice = Some(self.query(&claim).await?.invoice_address);
            self.local.save("claim", &claim)?;
        }
        let payment_hash = claim.payment_hash();
        let signer = self.session.channel_signer(claim.channel).await?;
        let mut settlement_sent = false;
        let mut pending = "waiting for the payer".to_string();
        for _ in 0..120 {
            if self.drive(Some(payment_hash)).await? {
                continue;
            }
            let current = self.query(&claim).await?;
            match current.status {
                Status::Open => {}
                Status::Received => {
                    pending = "awaiting a complete recoverable commitment".to_string();
                    if !settlement_sent {
                        let reference = match signer
                            .authorize_preimage_release(
                                payment_hash,
                                claim.secret,
                                now()?,
                                &self.rpc,
                            )
                            .await
                        {
                            Ok(reference) => reference,
                            Err(e) => {
                                pending = format!("release pending. {e}");
                                tokio::time::sleep(Duration::from_millis(350)).await;
                                continue;
                            }
                        };
                        ensure!(
                            claim.release.as_ref().is_none_or(|old| old == &reference),
                            "release reference changed"
                        );
                        claim.release = Some(reference);
                        self.local.save("claim", &claim)?;
                        let payload = json!({
                            "payment_hash":hash(payment_hash),
                            "payment_preimage":hash(claim.secret)
                        });
                        let _: SettleInvoiceResult = self
                            .rpc
                            .tenant(self.token()?, "settle_invoice", payload)
                            .await?;
                        settlement_sent = true;
                    }
                }
                Status::Paid => {
                    ensure!(claim.release.is_some(), "unapproved settlement");
                    match self.received(&claim).await {
                        Err(e) => pending = format!("final recovery check pending. {e}"),
                        Ok(receipt) => {
                            claim.receipt = Some(receipt.clone());
                            self.local.save("claim", &claim)?;
                            return Ok(receipt);
                        }
                    }
                }
                Status::Expired | Status::Cancelled => {
                    bail!("payment attempt expired or cancelled. The rebate remains outstanding")
                }
            }
            tokio::time::sleep(Duration::from_millis(350)).await;
        }
        bail!("{pending}. Resume this same claim with recover")
    }
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
