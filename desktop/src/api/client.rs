use std::{collections::BTreeMap, sync::Arc, time::Duration};

use serde::{Serialize, de::DeserializeOwned};
use thiserror::Error;

use super::endpoint::Endpoint;
use super::transport::{
    HttpMethod, RawResponse, RequestSpec, ReqwestTransport, Transport, TransportError,
};
use super::url::{ServerUrl, ServerUrlError};
use crate::domain::{PlaybackSession, SessionHolder, StreamPath, ViewerId};

#[derive(Debug, Error, Clone)]
pub enum ApiError {
    #[error("server URL must use http or https")]
    UnsupportedScheme,
    #[error("invalid server URL: {0}")]
    InvalidUrl(#[from] url::ParseError),
    #[error("request timed out")]
    Timeout,
    #[error("server could not be reached: {0}")]
    Unreachable(String),
    #[error("access denied")]
    AccessDenied,
    #[error("playback is active on another device")]
    PlaybackInUse {
        retry_after: Option<u64>,
        holder: Option<SessionHolder>,
    },
    #[error("the playback lease was lost")]
    PlaybackLeaseLost {
        retry_after: Option<u64>,
        holder: Option<SessionHolder>,
    },
    #[error("the playback session is no longer valid")]
    PlaybackSessionInvalid,
    #[error("queue changed; refresh and try again")]
    QueueChanged,
    #[error("the queue has no item there")]
    QueueEmpty,
    #[error("server returned {status}: {message}")]
    Http {
        status: u16,
        code: Option<String>,
        message: String,
    },
    #[error("server response was malformed: {0}")]
    Malformed(String),
}

impl ApiError {
    /// Short human-readable message for status banners and toasts.
    pub fn user_message(&self) -> String {
        match self {
            Self::AccessDenied => "This account is not allowed by the server.".to_owned(),
            Self::PlaybackInUse { holder, .. } | Self::PlaybackLeaseLost { holder, .. } => {
                let label = holder
                    .as_ref()
                    .map(SessionHolder::display_label)
                    .unwrap_or_else(|| "another device".to_owned());
                format!("Playback is active on {label}.")
            }
            Self::PlaybackSessionInvalid => "Playback session is no longer valid.".to_owned(),
            Self::QueueChanged => "Queue changed; refresh and try again.".to_owned(),
            Self::Http {
                status, message, ..
            } => {
                format!("Server returned {status}: {message}")
            }
            Self::Unreachable(message) => {
                format!("Unable to reach the server: {message}")
            }
            _ => self.to_string(),
        }
    }

    pub fn holder(&self) -> Option<SessionHolder> {
        match self {
            Self::PlaybackInUse { holder, .. } | Self::PlaybackLeaseLost { holder, .. } => {
                holder.clone()
            }
            _ => None,
        }
    }

    pub fn is_playback_session_unavailable(&self) -> bool {
        matches!(
            self,
            Self::PlaybackInUse { .. }
                | Self::PlaybackLeaseLost { .. }
                | Self::PlaybackSessionInvalid
        )
    }
}

impl From<TransportError> for ApiError {
    fn from(value: TransportError) -> Self {
        match value {
            TransportError::Timeout => Self::Timeout,
            TransportError::Unreachable(message) => Self::Unreachable(message),
        }
    }
}

impl From<ServerUrlError> for ApiError {
    fn from(value: ServerUrlError) -> Self {
        match value {
            ServerUrlError::UnsupportedScheme => Self::UnsupportedScheme,
            ServerUrlError::MissingHost => Self::InvalidUrl(url::ParseError::EmptyHost),
            ServerUrlError::Invalid(message) => Self::Malformed(message),
        }
    }
}

#[derive(Clone)]
pub struct ApiClient {
    base_url: ServerUrl,
    viewer_id: ViewerId,
    account_token: String,
    transport: Arc<dyn Transport>,
}

impl ApiClient {
    pub fn new(base_url: &str, viewer_id: impl Into<ViewerId>) -> Result<Self, ApiError> {
        Self::with_transport(base_url, viewer_id, ReqwestTransport::new()?)
    }

    pub fn with_transport(
        base_url: &str,
        viewer_id: impl Into<ViewerId>,
        transport: Arc<dyn Transport>,
    ) -> Result<Self, ApiError> {
        Ok(Self {
            base_url: ServerUrl::parse(base_url)?,
            viewer_id: viewer_id.into(),
            account_token: String::new(),
            transport,
        })
    }

    pub fn with_account_token(mut self, key: &str) -> Self {
        self.account_token = key.to_owned();
        self
    }

    pub fn account_token(&self) -> &str {
        &self.account_token
    }

    pub async fn account_session(
        &self,
        username: &str,
        password: &str,
        register: bool,
    ) -> Result<String, ApiError> {
        #[derive(serde::Deserialize)]
        struct Session {
            token: String,
        }
        let path = if register {
            "api/auth/register"
        } else {
            "api/auth/login"
        };
        let session: Session = self
            .json(
                HttpMethod::Post,
                path,
                Some(&serde_json::json!({ "username": username, "password": password })),
                None,
                Duration::from_secs(20),
            )
            .await?;
        Ok(session.token)
    }

    pub async fn verify_account_session(&self) -> Result<(), ApiError> {
        self.raw(
            HttpMethod::Get,
            "api/check-access",
            None::<&()>,
            None,
            Duration::from_millis(2_500),
        )
        .await?;
        Ok(())
    }

    pub async fn logout_account_session(&self) -> Result<(), ApiError> {
        self.raw(
            HttpMethod::Post,
            "api/auth/logout",
            None::<&()>,
            None,
            Duration::from_secs(5),
        )
        .await?;
        Ok(())
    }

    pub fn base_url(&self) -> &ServerUrl {
        &self.base_url
    }

    pub fn viewer_id(&self) -> &ViewerId {
        &self.viewer_id
    }

    /// Resolve a typed API route against the server origin.
    pub fn endpoint_url(&self, endpoint: &Endpoint) -> Result<url::Url, ApiError> {
        Ok(self.base_url.join(&endpoint.path())?)
    }

    pub fn playback_socket_url(&self) -> Result<url::Url, ApiError> {
        let mut url = self.base_url.join("api/playback/socket")?;
        let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
        url.set_scheme(scheme)
            .map_err(|_| ApiError::UnsupportedScheme)?;
        Ok(url)
    }

    /// Resolve a server-relative [`StreamPath`] (stream / subtitle URLs).
    pub fn absolute_url(&self, path: &StreamPath) -> Result<url::Url, ApiError> {
        Ok(self.base_url.join_stream(path)?)
    }

    pub async fn wait_for_stream_ready(&self, session: &PlaybackSession) -> Result<(), ApiError> {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Pending {
            status_url: Option<String>,
            retry_after: Option<u64>,
            code: Option<String>,
            error: Option<String>,
        }
        let url = self.absolute_url(&session.stream_url)?;
        for _ in 0..60 {
            let response = self
                .transport
                .execute(RequestSpec {
                    method: HttpMethod::Get,
                    url: url.clone(),
                    headers: BTreeMap::from([
                        ("Accept".to_owned(), "application/json".to_owned()),
                        (
                            "Authorization".to_owned(),
                            format!("Bearer {}", self.account_token),
                        ),
                        ("Range".to_owned(), "bytes=0-0".to_owned()),
                        ("X-Client-Platform".to_owned(), "desktop".to_owned()),
                        (
                            "X-Playback-Session".to_owned(),
                            session.session_id.as_str().to_owned(),
                        ),
                        (
                            "X-Viewer-ID".to_owned(),
                            session.viewer_id.as_str().to_owned(),
                        ),
                    ]),
                    json: None,
                    timeout: Duration::from_secs(20),
                })
                .await?;
            if matches!(response.status, 200 | 206) {
                return Ok(());
            }
            let pending: Pending = serde_json::from_slice(&response.body).unwrap_or(Pending {
                status_url: None,
                retry_after: None,
                code: None,
                error: None,
            });
            if !matches!(response.status, 202 | 409) || pending.status_url.is_none() {
                return Err(ApiError::Http {
                    status: response.status,
                    code: pending.code,
                    message: pending
                        .error
                        .unwrap_or_else(|| "Playback rendition is unavailable".to_owned()),
                });
            }
            tokio::time::sleep(Duration::from_secs(
                pending.retry_after.unwrap_or(5).min(30),
            ))
            .await;
        }
        Err(ApiError::Http {
            status: 408,
            code: Some("ENCODING_TIMEOUT".to_owned()),
            message: "Timed out waiting for playback rendition".to_owned(),
        })
    }

    pub fn is_insecure_remote(&self) -> bool {
        self.base_url.is_insecure_remote()
    }

    pub(crate) async fn json<T, B>(
        &self,
        method: HttpMethod,
        path: &str,
        body: Option<&B>,
        session: Option<&PlaybackSession>,
        timeout: Duration,
    ) -> Result<T, ApiError>
    where
        T: DeserializeOwned,
        B: Serialize + ?Sized,
    {
        let response = self.raw(method, path, body, session, timeout).await?;
        serde_json::from_slice(&response.body)
            .map_err(|error| ApiError::Malformed(error.to_string()))
    }

    pub(crate) async fn json_endpoint<T, B>(
        &self,
        endpoint: &Endpoint,
        body: Option<&B>,
        session: Option<&PlaybackSession>,
        timeout: Duration,
    ) -> Result<T, ApiError>
    where
        T: DeserializeOwned,
        B: Serialize + ?Sized,
    {
        self.json(endpoint.method(), &endpoint.path(), body, session, timeout)
            .await
    }

    pub(crate) async fn bytes(
        &self,
        method: HttpMethod,
        path: &str,
        session: Option<&PlaybackSession>,
    ) -> Result<Vec<u8>, ApiError> {
        Ok(self
            .raw(method, path, None::<&()>, session, Duration::from_secs(30))
            .await?
            .body)
    }

    pub(crate) async fn raw<B: Serialize + ?Sized>(
        &self,
        method: HttpMethod,
        path: &str,
        body: Option<&B>,
        session: Option<&PlaybackSession>,
        timeout: Duration,
    ) -> Result<RawResponse, ApiError> {
        let mut headers = BTreeMap::from([
            ("Accept".to_owned(), "application/json".to_owned()),
            ("X-Client-Platform".to_owned(), "desktop".to_owned()),
            ("X-Client-Name".to_owned(), "Dogmedia Desktop".to_owned()),
            ("X-Viewer-ID".to_owned(), self.viewer_id.as_str().to_owned()),
        ]);
        if !self.account_token.is_empty() {
            headers.insert(
                "Authorization".to_owned(),
                format!("Bearer {}", self.account_token),
            );
        }
        if body.is_some() {
            headers.insert("Content-Type".to_owned(), "application/json".to_owned());
        }
        if let Some(session) = session {
            headers.insert(
                "X-Playback-Session".to_owned(),
                session.session_id.as_str().to_owned(),
            );
            headers.insert(
                "X-Viewer-ID".to_owned(),
                session.viewer_id.as_str().to_owned(),
            );
        }
        let request = RequestSpec {
            method,
            url: self.base_url.join(path)?,
            headers,
            json: body
                .map(serde_json::to_value)
                .transpose()
                .map_err(|error| ApiError::Malformed(error.to_string()))?,
            timeout,
        };
        let response = self.transport.execute(request).await?;
        if !(200..300).contains(&response.status) {
            return Err(map_status(response));
        }
        Ok(response)
    }
}

fn map_status(response: RawResponse) -> ApiError {
    let payload: Option<serde_json::Value> = serde_json::from_slice(&response.body).ok();
    let code = payload
        .as_ref()
        .and_then(|value| value.get("code"))
        .and_then(|value| value.as_str())
        .map(str::to_owned);
    let message = payload
        .as_ref()
        .and_then(|value| value.get("error"))
        .and_then(|value| value.as_str())
        .unwrap_or("Request failed")
        .to_owned();
    let retry_after = payload
        .as_ref()
        .and_then(|value| value.get("retryAfter"))
        .and_then(serde_json::Value::as_u64);
    let holder = payload
        .as_ref()
        .and_then(|value| value.get("activeSession"))
        .and_then(|value| serde_json::from_value::<SessionHolder>(value.clone()).ok())
        .map(SessionHolder::normalized);
    match (response.status, code.as_deref()) {
        (403, _) | (401, Some("LOGIN_REQUIRED")) => ApiError::AccessDenied,
        (409, Some("PLAYBACK_IN_USE")) => ApiError::PlaybackInUse {
            retry_after,
            holder,
        },
        (409, Some("PLAYBACK_LEASE_LOST" | "PLAYBACK_NOT_OWNER")) => ApiError::PlaybackLeaseLost {
            retry_after,
            holder,
        },
        (401, Some("PLAYBACK_SESSION_INVALID")) => ApiError::PlaybackSessionInvalid,
        (409, _) => ApiError::QueueChanged,
        (status, _) => ApiError::Http {
            status,
            code,
            message,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playback_conflict_messages_do_not_imply_a_fixed_wait() {
        assert_eq!(
            ApiError::PlaybackInUse {
                retry_after: Some(8),
                holder: None,
            }
            .user_message(),
            "Playback is active on another device."
        );
        assert_eq!(
            ApiError::PlaybackLeaseLost {
                retry_after: Some(4),
                holder: Some(SessionHolder {
                    platform: Some("desktop".to_owned()),
                    device_label: Some("Studio PC".to_owned()),
                    media_id: None,
                    expires_in: Some(4),
                    playback: None,
                }),
            }
            .user_message(),
            "Playback is active on Studio PC."
        );
    }

    #[test]
    fn playback_conflict_mapping_retains_safe_holder() {
        let response = RawResponse {
            status: 409,
            body: br#"{"code":"PLAYBACK_IN_USE","error":"busy","retryAfter":15,"activeSession":{"platform":"desktop","deviceLabel":"Studio PC","mediaId":9,"expiresIn":15,"playback":{"mediaId":9,"action":"play","position":31,"duration":180,"loopMode":"queue","shuffleEnabled":true},"viewerId":"secret","sessionId":"secret","clientIp":"10.0.0.9"}}"#.to_vec(),
        };
        let error = map_status(response);
        let holder = error.holder().expect("holder retained");
        assert_eq!(holder.display_label(), "Studio PC");
        assert_eq!(holder.media_id.map(|id| id.get()), Some(9));
        assert_eq!(
            holder.playback.as_ref().map(|state| state.position),
            Some(31.0)
        );
        // Sensitive identifiers never reach the typed holder.
        assert!(holder.device_label.as_deref() != Some("secret"));
        assert_eq!(error.user_message(), "Playback is active on Studio PC.");
    }

    #[test]
    fn playback_conflict_mapping_normalizes_malformed_holder_fields() {
        let response = RawResponse {
            status: 409,
            body: format!(
                "{{\"code\":\"PLAYBACK_IN_USE\",\"activeSession\":{{\"platform\":\"tv\",\"deviceLabel\":\"  Living\\u0000   Room {}  \",\"mediaId\":-9}}}}",
                "x".repeat(80)
            )
            .into_bytes(),
        };
        let holder = map_status(response).holder().expect("holder retained");
        assert_eq!(holder.platform.as_deref(), Some("unknown"));
        assert_eq!(
            holder.display_label(),
            format!("Living Room {}", "x".repeat(52))
        );
        assert_eq!(holder.media_id, None);
        assert_eq!(holder.expires_in, None);
    }
}
