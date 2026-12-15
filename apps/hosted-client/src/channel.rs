use super::*;
use fiber_json_types::{
    ChannelSigningStatus, GetChannelSigningStatusResult, SubmitChannelSignatureParams,
    SubmitChannelSignatureResult,
};
use fiber_lsp_sdk::{ProcessOutcome, SigningIntent, SubmitParams};

#[derive(Serialize, Deserialize)]
struct Submitted {
    status: ChannelSigningStatus,
    params: SubmitChannelSignatureParams,
}

impl Wallet {
    pub fn channel(&self) -> Result<Hash256> {
        ensure!(
            self.session.state().bindings.len() == 1,
            "expected one dedicated channel"
        );
        Ok(*self.session.state().bindings.keys().next().unwrap())
    }

    pub async fn drive(&mut self, incoming: Option<Hash256>) -> Result<bool> {
        let channel = self.channel()?;
        let status: GetChannelSigningStatusResult = self
            .rpc
            .tenant(
                self.token()?,
                "get_channel_signing_status",
                json!({"channel_id":hash(channel)}),
            )
            .await?;
        ensure!(
            Hash256::from(status.channel_id) == channel,
            "unexpected signing channel"
        );
        let ChannelSigningStatus::SignatureRequired { request_id, .. } = &status.status else {
            return Ok(false);
        };
        let tag = format!("signature-{}", hex::encode(request_id.0));
        let signed = match self.local.load::<Submitted>(&tag)? {
            Some(saved) => {
                ensure!(saved.status == status.status, "signing request changed");
                saved
            }
            None => {
                let ProcessOutcome::NeedConfirmation(pending) = self
                    .session
                    .handle_channel_status(channel, status.status.clone(), now()?)
                    .await?
                else {
                    bail!("unexpected signing policy")
                };
                let prepared = &pending.prepared;
                ensure!(
                    prepared.review().warnings.is_empty(),
                    "unsafe signer transition"
                );
                match prepared.review().intent {
                    SigningIntent::CommitmentTransaction => {
                        let review = prepared
                            .commitment_review()
                            .ok_or_else(|| anyhow!("missing commitment checks"))?;
                        let data = &pending
                            .settlement
                            .as_ref()
                            .ok_or_else(|| anyhow!("missing settlement"))?
                            .data;
                        ensure!(
                            !review.has_outbound_changes
                                && review.local_amount >= review.previous_local_amount
                                && data.tlcs.len() <= 1
                                && data.tlcs.iter().all(|t| Some(t.payment_hash) == incoming),
                            "unapproved channel change"
                        );
                        if incoming.is_none() {
                            ensure!(
                                review.version == 1 && data.tlcs.is_empty(),
                                "expected opening only"
                            )
                        }
                    }
                    SigningIntent::Revocation
                        if incoming.is_some() && prepared.revocation_context().is_some() => {}
                    _ => bail!("only the approved incoming rebate is supported"),
                }
                let request_tag = format!("request-{}", hex::encode(request_id.0));
                if let Some(saved) = self.local.load::<ChannelSigningStatus>(&request_tag)? {
                    ensure!(saved == status.status, "pending signing request changed")
                }
                self.local.save(&request_tag, &status.status)?;
                let SubmitParams::Channel(params) = self.session.confirm(pending, now()?).await?
                else {
                    bail!("unexpected signer payload")
                };
                let result = Submitted {
                    status: status.status,
                    params,
                };
                self.local.save(&tag, &result)?;
                result
            }
        };
        let _: SubmitChannelSignatureResult = self
            .rpc
            .tenant(self.token()?, "submit_channel_signature", &signed.params)
            .await?;
        Ok(true)
    }
}
