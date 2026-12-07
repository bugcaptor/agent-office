use std::fs::{self, File};
use std::io::{self, Write};
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::ptr;

use windows_sys::Win32::Foundation::{LocalFree, GENERIC_WRITE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::Authorization::{
    ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows_sys::Win32::Security::{
    GetTokenInformation, TokenElevation, SECURITY_ATTRIBUTES, TOKEN_ELEVATION, TOKEN_QUERY,
};
use windows_sys::Win32::Storage::FileSystem::{CreateFileW, CREATE_NEW, FILE_ATTRIBUTE_NORMAL};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

pub(crate) fn can_host_sessions() -> bool {
    // 관리자 셸은 권한이 낮은 앱과 같은 사용자 데이터/호스트를 공유할 수 없다.
    let mut token = ptr::null_mut();
    // SAFETY: token은 쓰기 가능한 HANDLE이고 성공할 때 소유권을 받는다.
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
        return false;
    }
    // SAFETY: 위 호출에서 새 토큰 핸들을 받았다.
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    let mut elevation = TOKEN_ELEVATION::default();
    let mut returned = 0;
    // SAFETY: TokenElevation의 출력은 TOKEN_ELEVATION 크기의 고정 구조체다.
    let ok = unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenElevation,
            ptr::from_mut(&mut elevation).cast(),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut returned,
        )
    };
    ok != 0 && elevation.TokenIsElevated == 0
}

pub(super) fn publish_endpoint(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temp = path.with_extension(format!("new-{}", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut file = create_private_file(&temp)?;
        file.write_all(bytes)?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn create_private_file(path: &Path) -> io::Result<File> {
    // 소유 사용자와 SYSTEM에게만 읽기/쓰기 권한을 주고 Lower IL 프로세스의
    // 읽기도 차단한다. 일반 파일의 기본 무결성 규칙은 쓰기만 차단한다.
    // SACL에 보호(P) 플래그를 달면 SeSecurityPrivilege가 필요해 일반 사용자는
    // ERROR_PRIVILEGE_NOT_HELD(1314)로 실패한다. 레이블 ACE만은 특권 없이 설정된다.
    let sddl: Vec<_> = "D:P(A;;GA;;;OW)(A;;GA;;;SY)S:(ML;;NWNR;;;ME)"
        .encode_utf16()
        .chain([0])
        .collect();
    let mut descriptor = ptr::null_mut();
    // SAFETY: SDDL은 NUL 종료 문자열이고 descriptor가 결과 포인터를 받는다.
    let ok = unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            SDDL_REVISION_1,
            &mut descriptor,
            ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    let attrs = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: descriptor,
        bInheritHandle: 0,
    };
    let path: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: 경로와 attrs/descriptor는 호출 동안 살아 있다. 새 파일만 만든다.
    let handle = unsafe {
        CreateFileW(
            path.as_ptr(),
            GENERIC_WRITE,
            0,
            &attrs,
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL,
            ptr::null_mut(),
        )
    };
    let error = (handle == INVALID_HANDLE_VALUE).then(io::Error::last_os_error);
    // SAFETY: SDDL 변환 API가 LocalFree로 해제할 메모리를 반환했다.
    unsafe { LocalFree(descriptor) };
    if let Some(error) = error {
        return Err(error);
    }
    // SAFETY: CreateFileW가 반환한 유효한 새 파일 핸들의 소유권을 넘긴다.
    Ok(unsafe { File::from_raw_handle(handle) })
}
