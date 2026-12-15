use super::*;
use ckb_types::{
    packed::{OutPoint, Script, Transaction},
    prelude::*,
};
use fiber_json_types::{
    OpenChannelWithExternalFundingParams as Request,
    OpenChannelWithExternalFundingResult as Proposal, SubmitSignedFundingTxResult,
};
use fiber_lsp_sdk::{
    ChainVerifier, FundingVerifier, OpeningNetwork, SessionError, TenantOpeningRpc,
};
use sha2::{Digest, Sha256};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Intent {
    request: Request,
    network: OpeningNetwork,
    max_debit: u64,
    max_fee: u64,
}

#[derive(Serialize, Deserialize)]
struct Frozen {
    intent: Intent,
    proposal: Proposal,
}

struct Approved<'a> {
    frozen: &'a Frozen,
    rpc: &'a Rpc,
}

fn invalid() -> SessionError {
    SessionError::Invalid("funding proposal changed or was not independently verified".into())
}

#[async_trait::async_trait]
impl TenantOpeningRpc for Approved<'_> {
    async fn open_channel_with_external_funding(
        &self,
        _token: &str,
        request: Request,
    ) -> Result<Proposal, SessionError> {
        if json!(self.frozen.intent.request) != json!(request) {
            return Err(invalid());
        }
        Ok(self.frozen.proposal.clone())
    }
}

#[async_trait::async_trait]
impl FundingVerifier for Approved<'_> {
    async fn verify_funding(
        &self,
        request: &Request,
        proposal: &Proposal,
    ) -> Result<Vec<OutPoint>, SessionError> {
        if json!(self.frozen.intent.request) != json!(request)
            || json!(self.frozen.proposal) != json!(proposal)
        {
            return Err(invalid());
        }
        self.frozen
            .validate(self.rpc)
            .await
            .map(|result| result.points)
            .map_err(|_| invalid())
    }
}

struct Reviewed {
    points: Vec<OutPoint>,
    debit: u64,
    fee: u64,
    owner: Script,
    indices: Vec<usize>,
}
impl Frozen {
    fn digest(&self) -> Result<String> {
        Ok(hex::encode(Sha256::digest(serde_json::to_vec(self)?)))
    }

    async fn validate(&self, rpc: &Rpc) -> Result<Reviewed> {
        let owner: Script = self.intent.request.funding_lock_script.clone().into();
        let tx: Transaction = self.proposal.unsigned_funding_tx.clone().into();
        let raw = tx.raw();
        ensure!(
            !raw.inputs().is_empty()
                && !raw.outputs().is_empty()
                && raw.inputs().len() <= 64
                && raw.outputs().len() == raw.outputs_data().len()
                && raw.outputs().len() <= 65,
            "unsupported funding transaction"
        );
        let terms = self
            .proposal
            .opening_context
            .as_ref()
            .ok_or_else(|| anyhow!("missing channel terms"))?;
        ensure!(
            terms.local_amount == self.intent.request.funding_amount
                && terms.remote_amount
                    >= u128::from(terms.remote_reserved_ckb_amount) + crate::rebate::REBATE,
            "insufficient inbound capacity"
        );
        witness::check_script(&owner)?;
        let mut indices = Vec::new();
        let mut points = Vec::new();
        let mut locks = Vec::new();
        let (mut entries, mut ours) = (0u128, 0u128);
        for i in raw.inputs() {
            let point = i.previous_output();
            ensure!(
                !points.contains(&point) && i.since().as_slice() == [0; 8],
                "invalid funding input"
            );
            let cell = rpc.live_cell(&point).await?;
            ensure!(
                cell.data.is_empty() && cell.output.type_().to_opt().is_none(),
                "only native CKB inputs supported"
            );
            let value = u128::from(Unpack::<u64>::unpack(&cell.output.capacity()));
            entries += value;
            if cell.output.lock() == owner {
                indices.push(points.len());
                ours += value
            }
            locks.push(cell.output.lock());
            points.push(point);
        }
        let (mut exits, mut change) = (0u128, 0u128);
        for (index, (out, data)) in raw
            .outputs()
            .into_iter()
            .zip(raw.outputs_data())
            .enumerate()
        {
            ensure!(
                out.type_().to_opt().is_none() && data.raw_data().is_empty(),
                "unknown funding output"
            );
            ensure!(
                if index == 0 {
                    out.lock() != owner
                } else {
                    locks.contains(&out.lock())
                },
                "unexpected change destination"
            );
            let value = u128::from(Unpack::<u64>::unpack(&out.capacity()));
            exits += value;
            if out.lock() == owner {
                change += value
            }
        }
        let fee = u64::try_from(
            entries
                .checked_sub(exits)
                .ok_or_else(|| anyhow!("funding outputs exceed inputs"))?,
        )?;
        let debit = u64::try_from(
            ours.checked_sub(change)
                .ok_or_else(|| anyhow!("invalid owner change"))?,
        )?;
        ensure!(
            ours > 0
                && fee <= self.intent.max_fee
                && debit <= self.intent.max_debit
                && u128::from(debit) >= terms.local_amount
                && u128::from(debit) <= terms.local_amount + u128::from(fee),
            "wallet fee or debit exceeds reviewed terms"
        );
        Ok(Reviewed {
            points,
            debit,
            fee,
            owner,
            indices,
        })
    }
}

impl Wallet {
    pub fn funding(&self) -> Result<(Transaction, u64)> {
        let f = self.frozen()?;
        let reserve = f
            .proposal
            .opening_context
            .ok_or_else(|| anyhow!("missing channel terms"))?
            .local_reserved_ckb_amount;
        Ok((f.proposal.unsigned_funding_tx.into(), reserve))
    }
    fn frozen(&self) -> Result<Frozen> {
        self.local
            .load("proposal")?
            .ok_or_else(|| anyhow!("request an opening proposal first"))
    }

    pub async fn prepare(&mut self) -> Result<Value> {
        ensure!(
            self.session.state().bindings.is_empty(),
            "dedicated channel already bound"
        );
        let material = self.session.allocate_pending_channel().await?;
        self.local.save("session", self.session.state())?;
        let key = fiber_lsp_sdk::json::open_material_to_rpc(&material)
            .base_public_keys
            .tlc_base_key
            .0;
        let temporary: Hash256 =
            fiber_types::blake2b_hash_with_salt(&[key, [0; 33]].concat(), &[]).into();
        let mut info = self.info();
        info["temporary_channel_id"] = json!(hash(temporary));
        Ok(info)
    }

    pub async fn propose(&mut self, path: &str) -> Result<Value> {
        ensure!(
            self.session.state().bindings.is_empty(),
            "dedicated channel already bound"
        );
        let mut intent: Intent = serde_json::from_slice(&private_file(Path::new(path))?)
            .map_err(|_| anyhow!("invalid opening file"))?;
        let r = &mut intent.request;
        ensure!(
            r.pubkey.0 == self.trampoline.serialize()
                && r.public == Some(false)
                && r.funding_udt_type_script.is_none()
                && r.external_channel_signer.is_none()
                && r.shutdown_script == r.funding_lock_script
                && r.commitment_delay_epoch.is_some()
                && r.commitment_fee_rate.is_some()
                && r.funding_amount > 0
                && r.funding_amount <= u128::from(intent.max_debit)
                && intent.max_fee > 0,
            "invalid opening terms"
        );
        self.rpc.check_chain().await?;
        let material = self.session.allocate_pending_channel().await?;
        self.local.save("session", self.session.state())?;
        r.external_channel_signer = Some(fiber_lsp_sdk::json::open_material_to_rpc(&material));
        if let Some(previous) = self.local.load::<Intent>("intent")? {
            ensure!(json!(intent) == json!(previous), "opening terms changed")
        }
        self.local.save("intent", &intent)?;
        let frozen = match self.local.load::<Frozen>("proposal")? {
            Some(saved) => saved,
            None => {
                let proposal = self
                    .rpc
                    .tenant(
                        self.token()?,
                        "open_channel_with_external_funding",
                        &intent.request,
                    )
                    .await?;
                let frozen = Frozen { intent, proposal };
                self.local.save("proposal", &frozen)?;
                frozen
            }
        };
        let Reviewed { debit, fee, .. } = frozen.validate(&self.rpc).await?;
        Ok(
            json!({"digest":frozen.digest()?,"debit":debit.to_string(),"fee":fee.to_string(),"proposal":frozen.proposal,"intent":frozen.intent,"readyForFunding":false}),
        )
    }

    pub async fn approve(&mut self, digest: &str) -> Result<Value> {
        let frozen = self.frozen()?;
        ensure!(
            digest == frozen.digest()?,
            "approval does not match funding transaction"
        );
        let checked = Approved {
            frozen: &frozen,
            rpc: &self.rpc,
        };
        self.session
            .open_tenant_channel(
                frozen.intent.request.clone(),
                &frozen.intent.network,
                &checked,
                &checked,
                &self.local,
            )
            .await?;
        for _ in 0..80 {
            self.drive(None).await?;
            if self.opening_verified().await? {
                let mut out = self.info();
                out["readyForFunding"] = json!(true);
                out["unsigned_funding_tx"] = json!(frozen.proposal.unsigned_funding_tx);
                return Ok(out);
            }
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        }
        bail!("awaiting a recoverable channel exit. Retry open with the same digest")
    }

    async fn opening_verified(&self) -> Result<bool> {
        let signer = self.session.channel_signer(self.channel()?).await?;
        Ok(signer.has_verified_opening_exit().await?
            && signer
                .recovery_records()
                .await?
                .iter()
                .any(|x| x.reference.for_remote && x.reference.version == 1))
    }

    pub async fn sign_funding(&self, digest: &str, path: &str) -> Result<Value> {
        let frozen = self.frozen()?;
        ensure!(
            digest == frozen.digest()?
                && self.opening_verified().await?
                && self.channel()? == frozen.proposal.channel_id.into(),
            "unapproved funding transaction"
        );
        let reviewed = frozen.validate(&self.rpc).await?;
        let key = private_file(Path::new(path))?;
        let raw: &[u8; 32] = key
            .as_slice()
            .try_into()
            .map_err(|_| anyhow!("expected an independent 32-byte wallet key"))?;
        let mut secret = SecretKey::from_byte_array(raw)?;
        let signed = witness::sign(
            &frozen.proposal.unsigned_funding_tx.into(),
            &reviewed.owner,
            &reviewed.indices,
            &secret,
        );
        secret.non_secure_erase();
        let tx = ckb_jsonrpc_types::Transaction::from(signed?);
        self.local.save("owner-signed", &tx)?;
        Ok(json!(tx))
    }

    pub async fn submit(&mut self, path: &str, verify_only: bool) -> Result<Value> {
        let frozen = self.frozen()?;
        ensure!(
            self.opening_verified().await? && self.channel()? == frozen.proposal.channel_id.into(),
            "unverified opening"
        );
        let signed: ckb_jsonrpc_types::Transaction =
            serde_json::from_slice(&private_file(Path::new(path))?)
                .map_err(|_| anyhow!("expected signed transaction"))?;
        let tx: Transaction = signed.clone().into();
        let original: Transaction = frozen.proposal.unsigned_funding_tx.clone().into();
        ensure!(
            tx.raw().as_slice() == original.raw().as_slice()
                && !tx.witnesses().is_empty()
                && tx.witnesses().as_slice() != original.witnesses().as_slice(),
            "funding transaction changed or unsigned"
        );
        if !verify_only
            && let Some(sent) = self
                .local
                .load::<SubmitSignedFundingTxResult>("submitted")?
        {
            ensure!(
                self.local
                    .load::<ckb_jsonrpc_types::Transaction>("signed")?
                    .is_some_and(|saved| json!(saved) == json!(signed)),
                "provider already accepted another witness"
            );
            return Ok(json!(sent));
        }
        let reviewed = frozen.validate(&self.rpc).await?;
        witness::verify(&original, &tx, &reviewed.owner, &reviewed.indices)?;
        if verify_only {
            return Ok(
                json!({"verified":true,"funding_tx_hash":format!("0x{}",hex::encode(tx.calc_tx_hash().as_slice())),"ownerInputs":reviewed.indices}),
            );
        }
        if let Some(prior) = self
            .local
            .load::<ckb_jsonrpc_types::Transaction>("signed")?
        {
            ensure!(json!(prior) == json!(signed), "wallet signature changed")
        }
        self.local.save("signed", &signed)?;
        let sent: SubmitSignedFundingTxResult = self
            .rpc
            .tenant(
                self.token()?,
                "submit_signed_funding_tx",
                json!({"channel_id":frozen.proposal.channel_id,"signed_funding_tx":signed}),
            )
            .await?;
        ensure!(
            sent.channel_id == frozen.proposal.channel_id
                && sent.funding_tx_hash.0.as_slice() == tx.calc_tx_hash().as_slice(),
            "provider returned an unexpected transaction"
        );
        self.local.save("submitted", &sent)?;
        Ok(json!(sent))
    }
}
