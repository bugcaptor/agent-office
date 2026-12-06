// src-tauri/src/ipc/commands/character_zip.rs
//
// 캐릭터 묶음 내보내기·가져오기. 캐릭터 번들(`*.aoc.json`, 이슈 #77) 여러 개를 zip 하나로
// 쓰고 읽는다. 번들 만들기·파싱·검증과 캐릭터 만들기는 렌더러가 하고(한 개짜리 내보내기와
// 같은 코드), 여기서는 다이얼로그와 zip 포장만 한다.
//
// 읽기 규칙: zip 안의 `.json` 파일만(하위 폴더 포함) 텍스트로 돌려준다. macOS가 붙이는
// `__MACOSX/`·`._*` 부속 파일은 보지 않는다. 너무 크거나 UTF-8이 아닌 `.json`은 이름만
// `skipped`로 알린다 — 렌더러가 건너뛴 파일로 보여 준다.

use std::io::{Read, Seek, Write};

use serde::{Deserialize, Serialize};

/// 번들 한 개의 상한. 초상 2 MiB + 스프라이트·미니미 1 MiB씩을 base64로 담아도 6 MiB 안쪽이다.
const MAX_ENTRY_BYTES: u64 = 8 * 1024 * 1024;
/// zip 하나에서 읽을 `.json`의 수와 합계 상한(압축 폭탄 방지).
const MAX_ENTRIES: usize = 500;
const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;

/// zip 안 텍스트 파일 하나. `name`은 zip 안 경로(내보낼 때는 파일 이름).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ZipTextEntry {
    pub name: String,
    pub content: String,
}

/// 가져오기 결과: 읽은 `.json`들과 읽지 못한 `.json`의 zip 안 경로.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterZipRead {
    pub entries: Vec<ZipTextEntry>,
    pub skipped: Vec<String>,
}

/// zip 안에 쓸 파일 이름: 경로 구분자·제어 문자를 `_`로 바꾸고, 같은 이름이 이미 있으면
/// `이름 (2).aoc.json`처럼 번호를 붙인다(대소문자 무시 — 대소문자를 안 가리는 파일 시스템에서 풀어도 겹치지 않게).
fn unique_entry_name(raw: &str, used: &mut Vec<String>) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c == '/' || c == '\\' || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.').to_string();
    let base = if cleaned.is_empty() {
        "character.aoc.json".to_string()
    } else {
        cleaned
    };
    let (stem, ext) = match base.to_ascii_lowercase().find(".aoc.json") {
        Some(i) if i > 0 => (base[..i].to_string(), base[i..].to_string()),
        _ => match base.rfind('.') {
            Some(i) if i > 0 => (base[..i].to_string(), base[i..].to_string()),
            _ => (base.clone(), String::new()),
        },
    };
    let mut name = base.clone();
    let mut n = 2;
    while used.iter().any(|u| u.eq_ignore_ascii_case(&name)) {
        name = format!("{stem} ({n}){ext}");
        n += 1;
    }
    used.push(name.clone());
    name
}

/// 텍스트 파일들을 zip으로 쓴다(Deflate). 이름은 `unique_entry_name`으로 다듬는다.
pub fn write_character_zip<W: Write + Seek>(
    out: W,
    entries: &[ZipTextEntry],
) -> Result<(), String> {
    use zip::write::SimpleFileOptions;
    let mut zip = zip::ZipWriter::new(out);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o644);
    let mut used = Vec::new();
    for entry in entries {
        let name = unique_entry_name(&entry.name, &mut used);
        zip.start_file(name, options).map_err(|e| e.to_string())?;
        zip.write_all(entry.content.as_bytes())
            .map_err(|e| e.to_string())?;
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

/// macOS 압축이 붙이는 부속 파일(리소스 포크·폴더 메타)인가.
fn is_mac_sidecar(name: &str) -> bool {
    name.starts_with("__MACOSX/")
        || name
            .rsplit('/')
            .next()
            .is_some_and(|base| base.starts_with("._"))
}

/// zip에서 `.json` 파일들을 텍스트로 읽는다. zip 안 순서를 유지한다.
pub fn read_character_zip<R: Read + Seek>(input: R) -> Result<CharacterZipRead, String> {
    let mut archive =
        zip::ZipArchive::new(input).map_err(|e| format!("zip을 읽지 못했습니다: {e}"))?;
    let mut entries = Vec::new();
    let mut skipped = Vec::new();
    let mut total: u64 = 0;
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        if file.is_dir() {
            continue;
        }
        let name = file.name().replace('\\', "/");
        if is_mac_sidecar(&name) || !name.to_ascii_lowercase().ends_with(".json") {
            continue;
        }
        if entries.len() >= MAX_ENTRIES
            || file.size() > MAX_ENTRY_BYTES
            || total + file.size() > MAX_TOTAL_BYTES
        {
            skipped.push(name);
            continue;
        }
        // 헤더의 크기를 믿지 않고 상한까지만 읽는다.
        let mut buf = Vec::new();
        (&mut file)
            .take(MAX_ENTRY_BYTES + 1)
            .read_to_end(&mut buf)
            .map_err(|e| e.to_string())?;
        if buf.len() as u64 > MAX_ENTRY_BYTES {
            skipped.push(name);
            continue;
        }
        total += buf.len() as u64;
        match String::from_utf8(buf) {
            Ok(mut content) => {
                if content.starts_with('\u{feff}') {
                    content.remove(0);
                }
                entries.push(ZipTextEntry { name, content });
            }
            Err(_) => skipped.push(name),
        }
    }
    Ok(CharacterZipRead { entries, skipped })
}

/// 캐릭터 묶음 내보내기: 저장 다이얼로그(zip)로 고른 곳에 번들들을 zip으로 쓴다.
/// 저장한 절대 경로, 취소 시 None.
#[tauri::command(rename_all = "camelCase")]
pub async fn export_characters_zip(
    app: tauri::AppHandle,
    default_name: String,
    filter_name: String,
    entries: Vec<ZipTextEntry>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(default_name)
        .add_filter(filter_name, &["zip"])
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let picked = rx
        .await
        .map_err(|_| "저장 다이얼로그가 응답 없이 종료되었습니다".to_string())?;
    let Some(fp) = picked else { return Ok(None) };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    // 다 쓴 뒤에 옮겨, 실패해도 같은 이름의 기존 파일을 반쯤 쓴 zip으로 덮지 않는다.
    let tmp = path.with_extension("zip.part");
    let written = std::fs::File::create(&tmp)
        .map_err(|e| e.to_string())
        .and_then(|file| write_character_zip(std::io::BufWriter::new(file), &entries))
        .and_then(|_| std::fs::rename(&tmp, &path).map_err(|e| e.to_string()));
    if let Err(e) = written {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// 캐릭터 묶음 가져오기: 열기 다이얼로그(zip)로 고른 zip에서 `.json`들을 읽어 돌려준다.
/// 파싱·검증은 렌더러가 한다. 취소 시 None.
#[tauri::command(rename_all = "camelCase")]
pub async fn import_characters_zip(
    app: tauri::AppHandle,
    filter_name: String,
) -> Result<Option<CharacterZipRead>, String> {
    use tauri_plugin_dialog::DialogExt;

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter(filter_name, &["zip"])
        .pick_file(move |path| {
            let _ = tx.send(path);
        });
    let picked = rx
        .await
        .map_err(|_| "열기 다이얼로그가 응답 없이 종료되었습니다".to_string())?;
    let Some(fp) = picked else { return Ok(None) };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    tokio::task::spawn_blocking(move || {
        let file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
        read_character_zip(std::io::BufReader::new(file))
    })
    .await
    .map_err(|e| e.to_string())?
    .map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn entry(name: &str, content: &str) -> ZipTextEntry {
        ZipTextEntry {
            name: name.into(),
            content: content.into(),
        }
    }

    fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut cur = Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut cur);
            let opts = zip::write::SimpleFileOptions::default();
            for (name, bytes) in files {
                if name.ends_with('/') {
                    zip.add_directory(*name, opts).unwrap();
                } else {
                    zip.start_file(*name, opts).unwrap();
                    zip.write_all(bytes).unwrap();
                }
            }
            zip.finish().unwrap();
        }
        cur.into_inner()
    }

    #[test]
    fn round_trip_keeps_order_and_dedupes_names() {
        let mut cur = Cursor::new(Vec::new());
        let input = vec![
            entry("Ann.aoc.json", "{\"a\":1}"),
            entry("ann.aoc.json", "{\"a\":2}"),
            entry("a/b\\c.aoc.json", "{\"a\":3}"),
            entry("", "{}"),
        ];
        write_character_zip(&mut cur, &input).unwrap();
        cur.set_position(0);
        let read = read_character_zip(cur).unwrap();
        let names: Vec<_> = read.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "Ann.aoc.json",
                "ann (2).aoc.json",
                "a_b_c.aoc.json",
                "character.aoc.json"
            ]
        );
        assert_eq!(read.entries[1].content, "{\"a\":2}");
        assert!(read.skipped.is_empty());
    }

    #[test]
    fn reads_only_json_and_skips_mac_sidecars_and_bad_text() {
        let bytes = zip_of(&[
            ("chars/", b""),
            ("chars/Bo.aoc.json", "\u{feff}{\"b\":1}".as_bytes()),
            ("chars/readme.txt", b"hi"),
            ("__MACOSX/chars/._Bo.aoc.json", b"\x00\x01"),
            ("chars/._Cy.aoc.json", b"\x00"),
            ("Bin.JSON", b"\xff\xfe\x00"),
        ]);
        let read = read_character_zip(Cursor::new(bytes)).unwrap();
        assert_eq!(read.entries, vec![entry("chars/Bo.aoc.json", "{\"b\":1}")]);
        assert_eq!(read.skipped, vec!["Bin.JSON".to_string()]);
    }

    #[test]
    fn not_a_zip_is_an_error() {
        assert!(read_character_zip(Cursor::new(b"not zip".to_vec())).is_err());
    }
}
