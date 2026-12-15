use crate::{Config, now, store::private_file};
use anyhow::{Result, anyhow, ensure};
use ckb_types::packed::{CellInput, OutPoint};
use fiber_lsp_sdk::{ChainVerifier, SignerError, VerifiedCell};
use fiber_types::Hash256;
use reqwest::{Client, redirect::Policy};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::time::Duration;

pub const GENESIS: &str = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";

#[derive(Clone)]
pub struct Rpc {
    client: Client,
    config: Config,
}

impl Rpc {
    pub fn new(config: &Config) -> Result<Self> {
        ensure!(
            config.gateway != config.chain
                && config.chain != config.rpc
                && config.gateway != config.rpc
                && ![config.gateway, config.chain, config.rpc].contains(&0),
            "expected distinct loopback ports"
        );
        Ok(Self {
            client: Client::builder()
                .no_proxy()
                .redirect(Policy::none())
                .timeout(Duration::from_secs(35))
                .build()?,
            config: config.clone(),
        })
    }
    async fn post(
        &self,
        port: u16,
        path: &str,
        bearer: Option<&str>,
        params: &impl Serialize,
    ) -> Result<Value> {
        let mut req = self
            .client
            .post(format!("http://127.0.0.1:{port}/{path}"))
            .json(params);
        if port == self.config.rpc {
            req = req.timeout(Duration::from_secs(100))
        }
        if let Some(token) = bearer {
            req = req.bearer_auth(token)
        }
        let method = params_label(port, &self.config);
        let mut res = req.send().await.map_err(|error| {
            if error.is_timeout() {
                anyhow!("{method} timed out")
            } else {
                anyhow!("{method} unavailable")
            }
        })?;
        ensure!(
            res.status().is_success(),
            "{method} rejected request with HTTP {}",
            res.status().as_u16()
        );
        let mut bytes = Vec::new();
        while let Some(chunk) = res.chunk().await? {
            ensure!(bytes.len() + chunk.len() < 4_000_000, "response too large");
            bytes.extend_from_slice(&chunk)
        }
        serde_json::from_slice(&bytes).map_err(|_| anyhow!("invalid local response"))
    }
    async fn request(
        &self,
        port: u16,
        bearer: Option<&str>,
        method: &str,
        params: Value,
    ) -> Result<Value> {
        let mut body = self
            .post(
                port,
                "",
                bearer,
                &json!({"jsonrpc":"2.0","id":1,"method":method,"params":params}),
            )
            .await
            .map_err(|e| anyhow!("{method} failed. {e}"))?;
        if let Some(code) = body.get("error").and_then(|e| e["code"].as_i64()) {
            anyhow::bail!("{method} failed with RPC code {code}")
        }
        ensure!(
            body["jsonrpc"] == "2.0"
                && body["id"] == 1
                && body.get("error").is_none()
                && body.get("result").is_some(),
            "{method} did not return a result"
        );
        Ok(body["result"].take())
    }
    pub async fn register(
        &self,
        params: &impl Serialize,
    ) -> Result<fiber_json_types::RegisterLspTenantResult> {
        let secret = private_file(&self.config.registration_bearer)?;
        let token = std::str::from_utf8(&secret)?.trim();
        ensure!(
            token.len() >= 32 && !token.chars().any(char::is_whitespace),
            "invalid registration credentials"
        );
        serde_json::from_value(
            self.post(self.config.gateway, "register", Some(token), params)
                .await?,
        )
        .map_err(|_| anyhow!("unexpected registration response"))
    }
    pub async fn tenant<T: DeserializeOwned>(
        &self,
        bearer: &str,
        method: &str,
        params: impl Serialize,
    ) -> Result<T> {
        let result = self
            .request(self.config.rpc, Some(bearer), method, json!([params]))
            .await?;
        serde_json::from_value(result).map_err(|_| anyhow!("unexpected {method} response"))
    }
    async fn chain(&self, method: &str, params: Value) -> Result<Value> {
        self.request(self.config.chain, None, method, params).await
    }
    pub async fn check_chain(&self) -> Result<()> {
        ensure!(
            self.chain("get_block_hash", json!(["0x0"])).await? == GENESIS,
            "expected CKB testnet"
        );
        let tip = self.chain("get_tip_header", json!([])).await?;
        ensure!(
            now()?.abs_diff(number(&tip["timestamp"])?) < 180_000,
            "independent CKB tip is stale"
        );
        Ok(())
    }
    async fn live(&self, outpoint: &OutPoint) -> Result<VerifiedCell> {
        self.check_chain().await?;
        let cell = self
            .chain(
                "get_live_cell",
                json!([ckb_jsonrpc_types::OutPoint::from(outpoint.clone()), true]),
            )
            .await?;
        ensure!(cell["status"] == "live", "funding cell unavailable");
        let output: ckb_jsonrpc_types::CellOutput =
            serde_json::from_value(cell["cell"]["output"].clone())
                .map_err(|_| anyhow!("get_live_cell returned an invalid output"))?;
        let data: ckb_jsonrpc_types::JsonBytes =
            serde_json::from_value(cell["cell"]["data"]["content"].clone())
                .map_err(|_| anyhow!("get_live_cell returned invalid cell data"))?;
        Ok(VerifiedCell {
            output: output.into(),
            data: data.as_bytes().to_vec(),
        })
    }
    async fn median(&self) -> Result<u64> {
        let tip = self.chain("get_tip_header", json!([])).await?;
        let median = number(
            &self
                .chain("get_block_median_time", json!([tip["hash"]]))
                .await?,
        )?;
        ensure!(
            now()?.abs_diff(median) < 900_000,
            "independent median time unavailable"
        );
        Ok(median)
    }
}

fn number(x: &Value) -> Result<u64> {
    Ok(u64::from_str_radix(
        x.as_str()
            .and_then(|v| v.strip_prefix("0x"))
            .ok_or_else(|| anyhow!("invalid quantity"))?,
        16,
    )?)
}

fn params_label(port: u16, config: &Config) -> &'static str {
    if port == config.chain {
        "CKB reader"
    } else if port == config.rpc {
        "tenant RPC"
    } else {
        "registration gateway"
    }
}
fn refuse() -> SignerError {
    SignerError::InvalidContent("no verified chain evidence for the requested operation".into())
}

#[async_trait::async_trait]
impl ChainVerifier for Rpc {
    async fn live_cell(&self, outpoint: &OutPoint) -> Result<VerifiedCell, SignerError> {
        self.live(outpoint).await.map_err(|e| {
            SignerError::InvalidContent(format!(
                "independent funding cell verification failed. {e}"
            ))
        })
    }
    async fn median_time_ms(&self) -> Result<u64, SignerError> {
        self.median().await.map_err(|e| {
            SignerError::InvalidContent(format!("independent median time verification failed. {e}"))
        })
    }
    async fn verify_commitment_lineage(
        &self,
        _source: Hash256,
        _point: &OutPoint,
    ) -> Result<(), SignerError> {
        Err(refuse())
    }
    async fn verify_maturity(&self, _inputs: &[CellInput]) -> Result<(), SignerError> {
        Err(refuse())
    }
}
