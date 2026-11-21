#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use std::io;
use whalehall_credential_helper::{
    CredentialBackend, HelperResponse, PlatformCredentialBackend, handle_request, read_request,
    write_response,
};

fn main() {
    let response = match read_request(io::stdin().lock()) {
        Ok(request) => {
            let backend = request.request.dev_store_path.as_ref().map(|path| {
                whalehall_credential_helper::DevFileBackend::new(std::path::PathBuf::from(path))
            });
            match backend {
                Some(backend) => handle_request(&backend, request),
                None => handle_request(&PlatformCredentialBackend, request),
            }
        }
        Err(code) => HelperResponse::Error(code),
    };
    let failed = matches!(response, HelperResponse::Error(_));
    if write_response(io::stdout().lock(), &response).is_err() || failed {
        std::process::exit(1);
    }
}
