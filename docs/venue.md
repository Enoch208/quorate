# Confirm a venue booking

The venue owner or authorised staff member controls the calendar. Quorate keeps the inventory lock, the operator’s decision and the payment receipts in PostgreSQL. Staff must check and update the external calendar themselves. Quorate has no access to a calendar provider. Test CKB has no cash value.

## Before accepting a game

Use the [private venue console](fiber-testnet.md#venue-console). Keep the V access code with the staff member responsible for the calendar. Give the captain their P01 code separately. The operator desk and an authenticated fixed slot with `practice` set to `false` use the workflow below. Practice calendars remain separate.

Start the updated payment worker before serving the updated web app. Its migration adds a calendar review record to each venue slot and enforces unique review and booking references. Keep just one application version active for this database during the transition.

1. Offer the pitch with its exact time zone, duration, price and joining deadline. Use the same unique field name for that physical pitch on every offer. P01 publishes the invitation.
2. In the venue’s own systems, block the exact field and times until the deadline shown beside **Block until**. Check that all sales channels honour the block. A Quorate offer alone cannot reserve a field.
3. As V, enter the original hold ID in **Calendar reference**, check the exclusive block and choose **Grant exclusive slot**. Use short references without personal data. A conflicting time range, expired offer or reused hold ID prevents a grant.
4. Players join with test wallets. The captain closes joining or waits for the deadline. A partial payment can never open the confirmation form. If the hold expires during collection, the worker stops new collections and reconciles dispatched payments. Only a verified payment can create a reimbursement.

## Record the venue’s decision

When the price has been collected, select **Review reservation**, then **Start calendar check**. **Wait for Verify the reservation to appear before committing on the venue calendar.** If this screen does not appear, refresh the same invitation. The first action only saves a review request. While that request is open, the slot remains blocked in Quorate, even after the hold deadline. No player receives a pass or a refund decision.

| What staff find on the original entry | What to do |
| --- | --- |
| The hold is valid and the venue can accept the game | Confirm that exact entry on the external calendar before the hold expires. Enter its final booking reference, attest to the result and choose **Record booking**. |
| The venue already committed before expiry | Verify the entry, field, time and reference. Record the same booking, including when the result arrives after expiry. Never create a second reservation. |
| The calendar timed out, staff cannot verify the result or systems disagree | Leave the review open. Keep the field blocked. Check the original hold with the venue operator. Use **Refresh testnet** to retrieve the saved decision in Quorate. |
| Staff verified there is no reservation | Release the external block. Choose **No booking found**, attest to the outcome and choose **Record refunds due**. A refund remains due until both wallets verify the transfer. |

If an action times out, reopen the same invitation with V and expand **Calendar record**. Refresh reads the durable Quorate decision against the original slot, price, time range and grant. It cannot independently verify a third-party provider. A matching retry returns the recorded outcome. A contradictory decision requires investigation. Do not cancel a game or create a new offer to clear a pending decision.

The captain and paid players can see the final booking reference. Only V sees the original hold reference. Later admissions retain the booking reference. Staff must update the player count in their calendar first. For a subsequent cancellation, coordinate the external cancellation and check the outstanding claims separately.

## Offline checks

Run `node --test tests/calendar.integration.ts` after installing the [review prerequisites](verification.md). These tests use simulated wallets, operator decisions and isolated PostgreSQL. They cover a restart after an uncertain decision, a verification after kick-off, conflicting results, a checked refusal and a partially paid roster. They make no external calendar change.
