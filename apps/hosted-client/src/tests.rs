use super::*;
use fiber_json_types::RegisterLspTenantResult;
use fiber_lsp_sdk::SignerStore;
use fiber_types::{Attribute, FeatureVector, InvoiceData};
use std::{
    fs::{self, DirBuilder, OpenOptions},
    io::Write,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
};

struct Case(Config);

fn key(n: u8) -> SecretKey {
    SecretKey::from_byte_array(&[n; 32]).unwrap()
}

impl Case {
    fn new() -> Result<Self> {
        let parent = std::env::temp_dir().join(hex::encode(random::<16>()?));
        let directory = parent.join("wallet");
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&directory)?;
        let storage = parent.join("key");
        OpenOptions::new()
            .mode(0o600)
            .write(true)
            .create_new(true)
            .open(&storage)?
            .write_all(&random::<32>()?)?;
        Ok(Self(Config {
            directory,
            key: storage,
            registration_bearer: parent.join("absent"),
            gateway: 1,
            rpc: 2,
            chain: 3,
            trampoline: key(1).public_key(SECP256K1).to_string(),
        }))
    }
    async fn registered(&self) -> Result<Wallet> {
        let mut wallet = Wallet::load(&self.0, true).await?;
        let reply = registration(&wallet, 2)?;
        wallet.accept_registration(reply)?;
        Ok(wallet)
    }
}

impl Drop for Case {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.0.key.parent().unwrap());
    }
}

fn registration(wallet: &Wallet, payee: u8) -> Result<RegisterLspTenantResult> {
    Ok(serde_json::from_value(json!({
        "tenant":{"tenant_id":wallet.session.tenant_id().as_str(),"root_signer_pubkey":wallet.session.identity_public_key().to_string(),
        "invoice_pubkey":key(payee).public_key(SECP256K1).to_string(),"channels":[],"created_at":"0x1","runtime_status":"active"},
        "access_token":"private-test-token","expires_at_ms":format!("0x{:x}",now()?+3_600_000)
    }))?)
}

fn fixture() -> Result<Claim> {
    Ok(Claim {
        name: "fixture-test".into(),
        created: now()?,
        channel: [4; 32].into(),
        secret: random::<32>()?.into(),
        before: 1,
        baseline: CommitmentReference {
            for_remote: false,
            version: 1,
            tx_hash: [13; 32].into(),
        },
        invoice: None,
        release: None,
        receipt: None,
    })
}

fn invoice(claim: &Claim, receiver: u8, route: u8, amount: u128) -> Result<String> {
    let mut features = FeatureVector::new();
    features.set_trampoline_routing_optional();
    let mut value = CkbInvoice {
        currency: Currency::Fibt,
        amount: Some(amount),
        signature: None,
        data: InvoiceData {
            timestamp: u128::from(claim.created),
            payment_hash: claim.payment_hash(),
            attrs: vec![
                Attribute::Feature(features),
                Attribute::PayeePublicKey(key(receiver).public_key(SECP256K1)),
                Attribute::TrampolineRouteHint(key(route).public_key(SECP256K1)),
                Attribute::HashAlgorithm(HashAlgorithm::Sha256),
                Attribute::ExpiryTime(Duration::from_secs(3600)),
                Attribute::FinalHtlcMinimumExpiryDelta(24 * HOUR),
            ],
        },
    };
    value.update_signature(|m| SECP256K1.sign_ecdsa_recoverable(m, &key(receiver)))?;
    Ok(value.to_string())
}

#[tokio::test]
async fn durable_tenant_is_pinned_and_one_writer_only() -> Result<()> {
    let case = Case::new()?;
    let mut wallet = case.registered().await?;
    let first = wallet.prepare().await?;
    assert!(Wallet::load(&case.0, false).await.is_err());
    assert!(!first.to_string().contains("private-test-token"));
    for file in fs::read_dir(&case.0.directory)? {
        let bytes = fs::read(file?.path())?;
        assert!(
            !bytes
                .windows(b"private-test-token".len())
                .any(|s| s == b"private-test-token")
        );
    }
    drop(wallet);
    assert!(Wallet::load(&case.0, true).await.is_err());
    let mut resumed = Wallet::load(&case.0, false).await?;
    assert_eq!(resumed.prepare().await?, first);
    assert_eq!(resumed.token()?, "private-test-token");
    assert!(
        resumed
            .accept_registration(registration(&resumed, 3)?)
            .is_err()
    );
    let mut foreign = registration(&resumed, 2)?;
    foreign.tenant.tenant_id = "other".into();
    assert!(resumed.accept_registration(foreign).is_err());
    let mut foreign = registration(&resumed, 2)?;
    foreign.tenant.root_signer_pubkey = None;
    assert!(resumed.accept_registration(foreign).is_err());
    assert_eq!(resumed.prepare().await?, first);
    drop(resumed);
    let mut moved = case.0.clone();
    moved.trampoline = key(3).public_key(SECP256K1).to_string();
    assert!(Wallet::load(&moved, false).await.is_err());
    Ok(())
}

#[tokio::test]
async fn preimage_stays_local_and_signed_terms_survive_restart() -> Result<()> {
    let case = Case::new()?;
    let wallet = case.registered().await?;
    let mut claim = fixture()?;
    let params = claim.params();
    assert_eq!(params["payment_hash"], hash(claim.payment_hash()));
    assert!(params.get("payment_preimage").is_none());
    assert!(!params.to_string().contains(&hash(claim.secret)));
    assert_eq!(params["amount"], "0xaba9500");
    assert_eq!(params["allow_mpp"], false);
    assert!(claim.authorization().inbound);
    let address = invoice(&claim, 2, 1, REBATE)?;
    claim.validate_invoice(&address, &wallet)?;
    let projection = json!(fiber_json_types::CkbInvoice::from(
        address.parse::<CkbInvoice>()?
    ));
    assert_eq!(projection["currency"], "Fibt");
    assert_eq!(projection["amount"], "0xaba9500");
    assert!(
        projection["signature"]
            .as_str()
            .is_some_and(|s| s.len() == 208)
    );
    assert!(
        projection["data"]["attrs"]
            .as_array()
            .unwrap()
            .contains(&json!({"feature":["TRAMPOLINE_ROUTING_OPTIONAL"]}))
    );
    for invalid in [
        invoice(&claim, 3, 1, REBATE)?,
        invoice(&claim, 2, 3, REBATE)?,
        invoice(&claim, 2, 1, REBATE + 1)?,
        invoice(&fixture()?, 2, 1, REBATE)?,
    ] {
        assert!(claim.validate_invoice(&invalid, &wallet).is_err());
    }
    claim.invoice = Some(address.clone());
    wallet.local.save("claim", &claim)?;
    drop(wallet);
    let mut session = Wallet::load(&case.0, false).await?;
    let loaded: Claim = session.local.load("claim")?.unwrap();
    assert_eq!(loaded.params(), params);
    assert_eq!(loaded.address()?, address);
    loaded.validate_invoice(&address, &session)?;
    assert!(session.received(&loaded).await.is_err());
    assert!(session.recover("unrelated").await.is_err());
    assert!(session.issue("fixture-test", "1").await.is_err());
    assert!(
        session
            .local
            .load::<Claim>("claim")?
            .unwrap()
            .release
            .is_none()
    );
    Ok(())
}

#[tokio::test]
async fn storage_cas_rejects_corruption_and_swaps() -> Result<()> {
    let case = Case::new()?;
    let wallet = case.registered().await?;
    let local = wallet.local;
    assert!(local.insert_if_absent(b"state", b"one").await?);
    assert!(!local.insert_if_absent(b"state", b"two").await?);
    assert!(
        !local
            .compare_and_swap(b"state", Some(b"two"), b"three")
            .await?
    );
    assert!(
        local
            .compare_and_swap(b"state", Some(b"one"), b"two")
            .await?
    );
    let name = |s: &[u8]| case.0.directory.join(hex::encode(Sha256::digest(s)));
    fs::rename(name(b"state"), name(b"other"))?;
    assert!(local.get(b"other").await.is_err());
    Ok(())
}

#[test]
fn proof_binds_claim_identity_route_amount_and_recovery() -> Result<()> {
    let body = json!({"claim":"c1","amount":"180000000","tenant":"t","root":"r","payee":"p","trampoline":"T","channel":"id","hash":"h","invoice":"i","status":"received","before":"1","after":"180000001","version":"3","commitment":"x","recovery":"y"});
    let proof = signed(body.clone(), &key(4))?;
    let compact = secp256k1::ecdsa::Signature::from_compact(&hex::decode(
        proof["signature"].as_str().unwrap(),
    )?)?;
    let encoded=br#"["quorate.hosted.rebate.v1","c1","180000000","t","r","p","T","id","h","i","received","1","180000001","3","x","y"]"#;
    let message = secp256k1::Message::from_digest(Sha256::digest(encoded).into());
    SECP256K1.verify_ecdsa(&message, &compact, &key(4).public_key(SECP256K1))?;
    for field in body.as_object().unwrap().keys() {
        let mut altered = body.clone();
        altered[field] = json!("altered");
        assert_ne!(signed(altered, &key(4))?["signature"], proof["signature"]);
    }
    assert!(
        SECP256K1
            .verify_ecdsa(&message, &compact, &key(3).public_key(SECP256K1))
            .is_err()
    );
    Ok(())
}

#[tokio::test]
async fn registration_contains_only_public_sdk_material_and_fresh_proof() -> Result<()> {
    let case = Case::new()?;
    let wallet = Wallet::load(&case.0, true).await?;
    let sdk = |id: [u8; 32]| {
        wallet
            .session
            .begin_registration(wallet.trampoline.into(), id.into(), 1)
    };
    let first = json!(sdk([11; 32])?);
    let second = json!(sdk([12; 32])?);
    assert_eq!(first.as_object().unwrap().len(), 4);
    assert_eq!(first["root_signer_pubkey"], wallet.info()["root"]);
    assert_eq!(first["signed_at"], "0x1");
    assert_eq!(first["request_id"], hash([11; 32].into()));
    assert_eq!(first["signature"].as_str().unwrap().len(), 128);
    assert_ne!(first["signature"], second["signature"]);
    assert_eq!(wallet.session.tenant_id().as_str().len(), 64);
    Ok(())
}

#[tokio::test]
async fn no_private_links_and_no_key_read_before_approved_exit() -> Result<()> {
    use std::os::unix::fs::{PermissionsExt, symlink};
    let case = Case::new()?;
    let wallet = case.registered().await?;
    let key = &case.0.key;
    let path = case.0.directory.join("link");
    symlink(key, &path)?;
    assert!(private_file(&path).is_err());
    fs::set_permissions(key, fs::Permissions::from_mode(0o640))?;
    assert!(private_file(key).is_err());
    let error = wallet
        .sign_funding("bad", "/missing/test-file")
        .await
        .unwrap_err();
    assert_eq!(error.to_string(), "request an opening proposal first");
    Ok(())
}
