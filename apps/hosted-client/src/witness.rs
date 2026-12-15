use super::*;
use ckb_types::{
    bytes::Bytes,
    packed::{Script, Transaction, WitnessArgs},
    prelude::*,
};
use fiber_types::blake2b_hash_with_salt;
use secp256k1::{
    Message,
    ecdsa::{RecoverableSignature, RecoveryId},
};

const SECP_TYPE: &str = "9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
const TESTNET_DEP_GROUP: &str = "f8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37";

pub fn check_script(owner: &Script) -> Result<()> {
    ensure!(
        hex::encode(owner.code_hash().as_slice()) == SECP_TYPE
            && owner.hash_type().as_slice() == [1]
            && owner.args().len() == 20,
        "expected standard CKB secp256k1 sighash lock"
    );
    Ok(())
}

fn check_key(owner: &Script, key: &PublicKey) -> Result<()> {
    check_script(owner)?;
    ensure!(
        owner.args().raw_data().as_ref() == &blake2b_hash_with_salt(&key.serialize(), &[])[..20],
        "signature does not match owner script"
    );
    Ok(())
}

fn check_group(tx: &Transaction, indices: &[usize]) -> Result<usize> {
    let raw = tx.raw();
    ensure!(
        raw.cell_deps()
            .into_iter()
            .any(|dep| dep.dep_type().as_slice() == [1]
                && dep.out_point().index().as_slice() == [0; 4]
                && hex::encode(dep.out_point().tx_hash().as_slice()) == TESTNET_DEP_GROUP),
        "missing standard CKB testnet secp256k1 dep group"
    );
    ensure!(
        !indices.is_empty()
            && indices.windows(2).all(|w| w[0] < w[1])
            && indices.iter().all(|i| *i < raw.inputs().len()),
        "invalid owner input group"
    );
    Ok(indices[0])
}

fn args(tx: &Transaction, index: usize) -> Result<WitnessArgs> {
    let Some(first) = tx.witnesses().get(index) else {
        return Ok(WitnessArgs::default());
    };
    let data = first.raw_data();
    if data.is_empty() {
        return Ok(WitnessArgs::default());
    }
    WitnessArgs::from_slice(&data).map_err(|_| anyhow!("invalid owner witness"))
}

fn replace_lock(witness: WitnessArgs, bytes: [u8; 65]) -> WitnessArgs {
    witness
        .as_builder()
        .lock(Some(Bytes::copy_from_slice(&bytes)).pack())
        .build()
}

fn digest(tx: &Transaction, indices: &[usize]) -> Result<Message> {
    let first = check_group(tx, indices)?;
    let mut data = tx.calc_tx_hash().as_slice().to_vec();
    let mut append = |raw: &[u8]| {
        data.extend_from_slice(&(raw.len() as u64).to_le_bytes());
        data.extend_from_slice(raw);
    };
    append(replace_lock(args(tx, first)?, [0; 65]).as_slice());
    for index in indices
        .iter()
        .copied()
        .skip(1)
        .chain(tx.raw().inputs().len()..tx.witnesses().len())
    {
        if let Some(witness) = tx.witnesses().get(index) {
            append(&witness.raw_data())
        }
    }
    Ok(Message::from_digest(blake2b_hash_with_salt(&data, &[])))
}

pub fn verify(
    original: &Transaction,
    tx: &Transaction,
    owner: &Script,
    indices: &[usize],
) -> Result<()> {
    let first = check_group(tx, indices)?;
    ensure!(
        original.raw().as_slice() == tx.raw().as_slice(),
        "changed raw funding transaction"
    );
    let original_first = args(original, first)?;
    let signed_first = args(tx, first)?;
    ensure!(
        replace_lock(original_first, [0; 65]).as_slice()
            == replace_lock(signed_first.clone(), [0; 65]).as_slice(),
        "non-lock witness data changed"
    );
    for index in 0..original.witnesses().len().max(tx.witnesses().len()) {
        if index == first {
            continue;
        }
        let frozen = original
            .witnesses()
            .get(index)
            .map(|w| w.raw_data())
            .unwrap_or_default();
        let current = tx
            .witnesses()
            .get(index)
            .map(|w| w.raw_data())
            .unwrap_or_default();
        ensure!(
            frozen == current
                && (index < tx.raw().inputs().len()
                    || tx.witnesses().len() == original.witnesses().len()),
            "unapproved witness mutation"
        );
    }
    let signature = signed_first
        .lock()
        .to_opt()
        .ok_or_else(|| anyhow!("missing owner signature"))?
        .raw_data();
    ensure!(signature.len() == 65, "expected a 65-byte owner signature");
    let recovery = RecoveryId::try_from(i32::from(signature[64]))?;
    let signature = RecoverableSignature::from_compact(&signature[..64], recovery)?;
    let msg = digest(tx, indices)?;
    let pubkey = SECP256K1.recover_ecdsa(&msg, &signature)?;
    check_key(owner, &pubkey)?;
    SECP256K1.verify_ecdsa(&msg, &signature.to_standard(), &pubkey)?;
    Ok(())
}

pub fn sign(
    unsigned: &Transaction,
    owner: &Script,
    indices: &[usize],
    key: &SecretKey,
) -> Result<Transaction> {
    check_key(owner, &key.public_key(SECP256K1))?;
    let first = check_group(unsigned, indices)?;
    let mut witnesses = unsigned.witnesses().into_iter().collect::<Vec<_>>();
    witnesses.resize_with(
        witnesses.len().max(unsigned.raw().inputs().len()),
        Default::default,
    );
    let tx = unsigned
        .clone()
        .as_builder()
        .witnesses(witnesses.clone().pack())
        .build();
    let signature = SECP256K1.sign_ecdsa_recoverable(&digest(&tx, indices)?, key);
    let (id, data) = signature.serialize_compact();
    let mut compact = [0; 65];
    compact[..64].copy_from_slice(&data);
    compact[64] = i32::from(id) as u8;
    witnesses[first] = replace_lock(args(&tx, first)?, compact).as_bytes().pack();
    let signed = tx.as_builder().witnesses(witnesses.pack()).build();
    verify(unsigned, &signed, owner, indices)?;
    Ok(signed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ckb_types::{
        core::TransactionBuilder,
        packed::{CellDep, CellInput, CellOutput, OutPoint},
    };
    fn typed(code: &str) -> [u8; 32] {
        hex::decode(code).unwrap().try_into().unwrap()
    }
    fn sample() -> Result<(Transaction, Script, SecretKey)> {
        let key = SecretKey::from_byte_array(&[21; 32])?;
        let args = blake2b_hash_with_salt(&key.public_key(SECP256K1).serialize(), &[]);
        let owner = Script::new_builder()
            .code_hash(typed(SECP_TYPE).pack())
            .hash_type(1u8)
            .args(args[..20].to_vec().pack())
            .build();
        let tx = TransactionBuilder::default()
            .cell_dep(
                CellDep::new_builder()
                    .dep_type(1u8)
                    .out_point(OutPoint::new(typed(TESTNET_DEP_GROUP).pack(), 0))
                    .build(),
            )
            .input(CellInput::new(OutPoint::new([1; 32].pack(), 0), 0))
            .input(CellInput::new(OutPoint::new([2; 32].pack(), 1), 0))
            .input(CellInput::new(OutPoint::new([3; 32].pack(), 2), 0))
            .output(
                CellOutput::new_builder()
                    .capacity(10_000_000_000u64)
                    .lock(owner.clone())
                    .build(),
            )
            .output_data(ckb_types::packed::Bytes::default())
            .witness([42u8].pack())
            .witness(ckb_types::packed::Bytes::default())
            .witness([23u8, 24].pack())
            .witness([88u8].pack())
            .build()
            .data();
        Ok((tx, owner, key))
    }
    #[test]
    fn signs_only_owner_group_and_includes_extra_witnesses() -> Result<()> {
        let (unsigned, owner, key) = sample()?;
        let indices = [1, 2];
        let signed = sign(&unsigned, &owner, &indices, &key)?;
        verify(&unsigned, &signed, &owner, &indices)?;
        assert_eq!(
            hex::encode(digest(&unsigned, &indices)?.as_ref()),
            "fefba71977738b8f018b07bd2861bb9ea9800629c9982b1e76ac8fc3298257fd"
        );
        assert_eq!(signed.witnesses().get(0).unwrap().raw_data().as_ref(), [42]);
        assert!(verify(&unsigned, &signed, &owner, &[1]).is_err());
        assert!(verify(&unsigned, &unsigned, &owner, &indices).is_err());
        assert!(
            sign(
                &unsigned,
                &owner,
                &indices,
                &SecretKey::from_byte_array(&[4; 32])?
            )
            .is_err()
        );
        for i in 0..4 {
            let mut witnesses: Vec<_> = signed.witnesses().into_iter().collect();
            let mut bytes = witnesses[i].raw_data().to_vec();
            bytes[0] ^= 1;
            witnesses[i] = bytes.pack();
            let invalid = signed
                .clone()
                .as_builder()
                .witnesses(witnesses.pack())
                .build();
            assert!(verify(&unsigned, &invalid, &owner, &indices).is_err());
        }
        Ok(())
    }
    #[test]
    fn rejects_wrong_dep_type_and_address() -> Result<()> {
        let (unsigned, owner, key) = sample()?;
        let dep = unsigned
            .raw()
            .cell_deps()
            .get(0)
            .unwrap()
            .as_builder()
            .dep_type(0u8)
            .build();
        let raw = unsigned
            .raw()
            .as_builder()
            .cell_deps(vec![dep].pack())
            .build();
        let changed = unsigned.clone().as_builder().raw(raw).build();
        assert!(sign(&changed, &owner, &[1, 2], &key).is_err());
        let wrong = owner.clone().as_builder().hash_type(0u8).build();
        assert!(sign(&unsigned, &wrong, &[1, 2], &key).is_err());
        assert!(sign(&unsigned, &owner, &[2, 1], &key).is_err());
        Ok(())
    }
}
