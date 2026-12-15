#![forbid(unsafe_code)]
mod channel;
mod opening;
mod rebate;
mod rpc;
mod store;
mod witness;

use anyhow::{Result, anyhow, bail, ensure};
use fiber_lsp_sdk::{HostedSession, RootKey, RootSigner, SigningPolicy};
use fiber_types::Hash256;
use rpc::Rpc;
use secp256k1::{PublicKey, SECP256K1, SecretKey};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use store::{Local, private_file, random};
use zeroize::Zeroize;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Config {
    directory: PathBuf,
    key: PathBuf,
    registration_bearer: PathBuf,
    gateway: u16,
    rpc: u16,
    chain: u16,
    trampoline: String,
}

#[derive(Serialize, Deserialize)]
struct Secrets {
    root: [u8; 32],
    receipt: [u8; 32],
    trampoline: String,
}

impl Drop for Secrets {
    fn drop(&mut self) {
        self.root.zeroize();
        self.receipt.zeroize();
    }
}

struct Wallet {
    local: Local,
    session: HostedSession<Local>,
    rpc: Rpc,
    trampoline: PublicKey,
    receipt: SecretKey,
    payee: Option<PublicKey>,
}

fn now() -> Result<u64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_millis()
        .try_into()?)
}
fn hash(value: Hash256) -> String {
    format!("0x{}", hex::encode(value.as_ref()))
}

impl Wallet {
    async fn load(config: &Config, create: bool) -> Result<Self> {
        let rpc = Rpc::new(config)?;
        let trampoline = config.trampoline.parse::<PublicKey>()?;
        ensure!(
            trampoline.to_string() == config.trampoline,
            "expected compressed Public T key"
        );
        let local = Local::open(&config.directory, &private_file(&config.key)?)?;
        let existing = local.load::<Secrets>("keys")?;
        let (session, receipt) = if create {
            ensure!(existing.is_none(), "wallet already exists");
            let made = RootSigner::create_random(local.clone()).await?;
            let secret = Secrets {
                root: made.root_key_backup.expose_secret(),
                receipt: random()?,
                trampoline: config.trampoline.clone(),
            };
            let receipt = SecretKey::from_byte_array(&secret.receipt)?;
            let session = HostedSession::new(made.root_signer);
            local.save("keys", &secret)?;
            local.save("session", session.state())?;
            (session, receipt)
        } else {
            let secret = existing.ok_or_else(|| anyhow!("initialize a new wallet explicitly"))?;
            ensure!(
                secret.trampoline == config.trampoline,
                "public node changed"
            );
            let root = RootSigner::open(RootKey::import(secret.root)?, local.clone()).await?;
            let state = local
                .load("session")?
                .ok_or_else(|| anyhow!("session unavailable"))?;
            (
                HostedSession::new(root).with_state(state),
                SecretKey::from_byte_array(&secret.receipt)?,
            )
        };
        let payee = local
            .load::<String>("payee")?
            .map(|s| s.parse())
            .transpose()?;
        ensure!(
            session.tenant_token().is_none() || payee.is_some(),
            "missing tenant invoice key"
        );
        Ok(Self {
            session: session.with_policy(SigningPolicy::Manual),
            local,
            rpc,
            trampoline,
            receipt,
            payee,
        })
    }
    fn token(&self) -> Result<&str> {
        self.session
            .tenant_token()
            .ok_or_else(|| anyhow!("register this wallet first"))
    }
    fn info(&self) -> Value {
        json!({
            "tenant":self.session.tenant_id().as_str(),
            "root":self.session.identity_public_key().to_string(),
            "trampoline":self.trampoline.to_string(),
            "payee":self.payee.map(|k|k.to_string()),
            "receiptKey":self.receipt.public_key(SECP256K1).to_string(),
            "channel":self.session.state().bindings.keys().next().copied().map(hash)
        })
    }
    async fn register(&mut self) -> Result<()> {
        let params = self.session.begin_registration(
            self.trampoline.into(),
            random::<32>()?.into(),
            now()?,
        )?;
        let result = self.rpc.register(&params).await?;
        self.accept_registration(result)
    }
    fn accept_registration(
        &mut self,
        result: fiber_json_types::RegisterLspTenantResult,
    ) -> Result<()> {
        let t = &result.tenant;
        let key = PublicKey::from_slice(&t.invoice_pubkey.0)?;
        ensure!(
            t.tenant_id == self.session.tenant_id().as_str()
                && t.root_signer_pubkey.as_ref().map(|k| k.0)
                    == Some(self.session.identity_public_key().serialize()),
            "registration identity mismatch"
        );
        ensure!(
            self.payee.is_none_or(|old| old == key)
                && key != self.trampoline
                && key != self.session.identity_public_key()
                && key != self.receipt.public_key(SECP256K1),
            "unexpected receiver key"
        );
        ensure!(
            result.expires_at_ms > now()? + 60_000,
            "expired registration token"
        );
        self.session.finish_registration(result)?;
        self.local.save("payee", &key.to_string())?;
        self.local.save("session", self.session.state())?;
        self.payee = Some(key);
        Ok(())
    }
}

async fn run() -> Result<Value> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    ensure!(args.len() >= 2, "supply a configuration and action");
    let cfg = private_file(Path::new(&args[0]))?;
    let config: Config =
        serde_json::from_slice(&cfg).map_err(|_| anyhow!("invalid owner configuration"))?;
    let mut wallet = Wallet::load(&config, args.len() == 2 && args[1] == "init").await?;
    let command = args[1].as_str();
    if matches!(command, "init" | "info") && args.len() == 2 {
        return Ok(wallet.info());
    }
    if command == "register" && args.len() == 2 {
        wallet.register().await?;
        return Ok(wallet.info());
    }
    ensure!(
        matches!(
            (command, args.len()),
            ("prepare" | "ready", 2)
                | ("invoice" | "sign", 4)
                | ("recover" | "propose" | "open" | "verify" | "submit", 3)
        ),
        "invalid wallet command"
    );
    if !matches!(command, "sign" | "verify") && wallet.session.is_token_near_expiry(now()?, 90_000)
    {
        wallet.register().await?
    }
    match (command, &args[2..]) {
        ("invoice", [name, amount]) => wallet.issue(name, amount).await,
        ("recover", [name]) => wallet.recover(name).await,
        ("prepare", []) => wallet.prepare().await,
        ("ready", []) => wallet.ready().await,
        ("propose", [path]) => wallet.propose(path).await,
        ("open", [digest]) => wallet.approve(digest).await,
        ("sign", [digest, path]) => wallet.sign_funding(digest, path).await,
        ("submit" | "verify", [path]) => wallet.submit(path, command == "verify").await,
        _ => bail!("unknown wallet command"),
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    match run().await {
        Ok(output) => println!("{output}"),
        Err(error) => {
            eprintln!("Hosted wallet stopped. {error}");
            std::process::exit(1)
        }
    }
}
