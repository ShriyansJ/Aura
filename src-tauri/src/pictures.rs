//! Pictures kept by mood boards, canvases, the planner and the image tools. Every one is copied into AURA's own
//! folder under a name made from its contents, so moving or deleting the original never breaks a board, and the
//! same picture is stored once.

use crate::store::{err, Res, Store};
use crate::{clipboard, http};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use serde::Serialize;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};

const LIMIT: u64 = 60 << 20;

#[derive(Serialize, Clone, Debug)]
pub struct Pic {
    pub file: String,
    pub thumb: String,
    pub w: u32,
    pub h: u32,
}

#[derive(Serialize)]
pub struct Imported {
    pics: Vec<Pic>,
    /// Files that could not be read, by name.
    failed: Vec<String>,
}

pub fn dir(app: &AppHandle) -> Res<PathBuf> {
    let d = app.path().app_local_data_dir().map_err(err)?.join("media");
    std::fs::create_dir_all(d.join("t")).map_err(err)?;
    Ok(d)
}

fn name_of(bytes: &[u8]) -> String {
    let h = |seed: u64| bytes.iter().fold(seed, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3));
    format!("{:016x}{:08x}", h(0xcbf29ce484222325), (h(0x9e3779b97f4a7c15) >> 32) as u32 ^ bytes.len() as u32)
}

/// Reads a picture the right way up: cameras store the turn beside the pixels.
pub fn decode(bytes: &[u8]) -> Res<(DynamicImage, ImageFormat)> {
    let bad = |_| "That picture could not be read. JPEG, PNG, WebP, GIF and BMP work.".to_string();
    let r = ImageReader::new(Cursor::new(bytes)).with_guessed_format().map_err(err)?;
    let f = r.format().ok_or_else(|| bad(()))?;
    let mut d = r.into_decoder().map_err(|_| bad(()))?;
    let turn = d.orientation().map_err(|_| bad(()))?;
    let mut img = DynamicImage::from_decoder(d).map_err(|_| bad(()))?;
    img.apply_orientation(turn);
    Ok((img, f))
}

pub fn encode(img: &DynamicImage, f: ImageFormat) -> Res<Vec<u8>> {
    let mut out = Cursor::new(vec![]);
    match f {
        ImageFormat::Jpeg => image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 92).encode_image(&flat(img)).map_err(err)?,
        _ => img.write_to(&mut out, f).map_err(err)?,
    }
    Ok(out.into_inner())
}

/// Lays transparent pixels on white, for formats without transparency.
fn flat(img: &DynamicImage) -> image::RgbImage {
    if !img.color().has_alpha() {
        return img.to_rgb8();
    }
    let src = img.to_rgba8();
    image::RgbImage::from_fn(src.width(), src.height(), |x, y| {
        let [r, g, b, a] = src.get_pixel(x, y).0.map(u32::from);
        image::Rgb([r, g, b].map(|c| ((c * a + 255 * (255 - a)) / 255) as u8))
    })
}

fn write(path: &Path, bytes: &[u8]) -> Res<()> {
    // Write then rename, so a crash never leaves half a picture behind.
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(err)?;
    std::fs::rename(&tmp, path).map_err(err)
}

pub fn keep(app: &AppHandle, bytes: &[u8]) -> Res<Pic> {
    let (img, f) = decode(bytes)?;
    keep_decoded(app, bytes, &img, f)
}

pub fn keep_decoded(app: &AppHandle, bytes: &[u8], img: &DynamicImage, f: ImageFormat) -> Res<Pic> {
    let d = dir(app)?;
    let name = name_of(bytes);
    let file = d.join(format!("{name}.{}", f.extensions_str().first().unwrap_or(&"img")));
    let clear = img.color().has_alpha() && img.to_rgba8().pixels().any(|p| p[3] < 250);
    let thumb = d.join("t").join(format!("{name}.{}", if clear { "png" } else { "jpg" }));
    if !file.exists() {
        write(&file, bytes)?;
    }
    if !thumb.exists() {
        let small = if img.width() > 520 { img.resize(520, 4000, image::imageops::Triangle) } else { img.clone() };
        write(&thumb, &encode(&small, if clear { ImageFormat::Png } else { ImageFormat::Jpeg })?)?;
    }
    Ok(Pic { file: text(&file), thumb: text(&thumb), w: img.width(), h: img.height() })
}

fn text(p: &Path) -> String {
    p.to_string_lossy().into()
}

/// Pages may only name pictures AURA keeps itself.
pub fn own(app: &AppHandle, file: &str) -> Res<PathBuf> {
    let p = PathBuf::from(file);
    let name = p.file_name().ok_or("no such picture")?;
    let safe = dir(app)?.join(name);
    if safe == p && p.is_file() { Ok(p) } else { Err("That picture is no longer there.".into()) }
}

#[tauri::command(async)]
pub fn picture_import(app: AppHandle, paths: Vec<String>) -> Res<Imported> {
    let mut out = Imported { pics: vec![], failed: vec![] };
    for p in paths {
        let big = std::fs::metadata(&p).map(|m| m.len() > LIMIT).unwrap_or(true);
        match if big { Err("too large".to_string()) } else { std::fs::read(&p).map_err(err).and_then(|b| keep(&app, &b)) } {
            Ok(x) => out.pics.push(x),
            Err(_) => out.failed.push(Path::new(&p).file_name().map(|n| n.to_string_lossy().into()).unwrap_or(p)),
        }
    }
    Ok(out)
}

/// Takes the bytes of something pasted or dropped.
#[tauri::command(async)]
pub fn picture_add(app: AppHandle, request: tauri::ipc::Request<'_>) -> Res<Pic> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => keep(&app, b),
        _ => Err("no picture".into()),
    }
}

#[tauri::command(async)]
pub fn picture_fetch(app: AppHandle, url: String) -> Res<Pic> {
    keep(&app, &http::get_bytes(&url, LIMIT)?.1)
}

/// What an address holds: the picture itself, or the pictures on a page.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Found {
    Picture { pic: Pic },
    Page { title: String, links: Vec<String> },
}

#[tauri::command(async)]
pub fn picture_find(app: AppHandle, url: String) -> Res<Found> {
    let (kind, bytes) = http::get_bytes(&url, LIMIT)?;
    if kind.starts_with("text/") || kind.contains("html") {
        let (title, links) = page(&String::from_utf8_lossy(&bytes));
        let mut all: Vec<String> = vec![];
        for l in links.iter().filter_map(|l| http::absolute(&url, l)) {
            if !all.contains(&l) {
                all.push(l);
            }
        }
        all.truncate(36);
        if all.is_empty() {
            return Err("No pictures were found on that page. Some sites only load them for a signed-in browser, so try dragging the picture in instead.".into());
        }
        return Ok(Found::Page { title, links: all });
    }
    Ok(Found::Picture { pic: keep(&app, &bytes)? })
}

fn unescape(s: &str) -> String {
    s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">")
}

fn attribute<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let low = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = low[from..].find(name).map(|i| i + from) {
        from = i + name.len();
        let before = low[..i].chars().next_back()?;
        let rest = tag[from..].trim_start();
        if !before.is_whitespace() || !rest.starts_with('=') {
            continue;
        }
        let v = rest[1..].trim_start();
        let q = v.chars().next()?;
        return if q == '"' || q == '\'' { v[1..].split(q).next() } else { v.split(|c: char| c.is_whitespace() || c == '>').next() };
    }
    None
}

/// The title of a page, once all of it has arrived.
pub fn title(html: &str) -> Option<String> {
    let low = html.to_ascii_lowercase();
    let from = low.find("<title")?;
    let from = from + low[from..].find('>')? + 1;
    let t = unescape(&html[from..from + low[from..].find("</title")?]).split_whitespace().collect::<Vec<_>>().join(" ");
    (!t.is_empty()).then_some(t)
}

/// The title and picture addresses of a page, the one it chose for sharing first.
fn page(html: &str) -> (String, Vec<String>) {
    let (mut title, mut shared, mut links) = (String::new(), vec![], vec![]);
    for piece in html.split('<').skip(1) {
        let end = piece.find('>').unwrap_or(piece.len());
        let (tag, after) = (&piece[..end], piece.get(end + 1..).unwrap_or(""));
        let low = tag.get(..8).unwrap_or(tag).to_ascii_lowercase();
        if low.starts_with("title") && title.is_empty() {
            title = unescape(after.trim());
        } else if low.starts_with("meta") {
            let what = attribute(tag, "property").or(attribute(tag, "name")).unwrap_or("");
            if matches!(what, "og:image" | "twitter:image" | "og:image:url") {
                shared.extend(attribute(tag, "content").map(unescape));
            }
        } else if low.starts_with("img") || low.starts_with("source") {
            // The last entry of a set is the largest.
            let set = attribute(tag, "srcset").or(attribute(tag, "data-srcset")).and_then(|s| s.split(", ").last()).and_then(|s| s.split_whitespace().next());
            let one = set.or(attribute(tag, "data-src")).or(attribute(tag, "src")).map(unescape);
            links.extend(one.filter(|l| !l.starts_with("data:") && !l.to_ascii_lowercase().contains(".svg")));
        }
    }
    shared.extend(links);
    (title, shared)
}

/// Saves a copy where the user chose, converting when the extension asks for another format.
#[tauri::command(async)]
pub fn picture_export(app: AppHandle, file: String, path: String) -> Res<()> {
    let src = own(&app, &file)?;
    let want = ImageFormat::from_path(&path).unwrap_or(ImageFormat::Png);
    if ImageFormat::from_path(&src).ok() == Some(want) {
        return std::fs::copy(src, path).map(|_| ()).map_err(err);
    }
    let img = decode(&std::fs::read(src).map_err(err)?)?.0;
    std::fs::write(path, encode(&img, want)?).map_err(err)
}

#[tauri::command(async)]
pub fn picture_copy(app: AppHandle, file: String) -> Res<()> {
    let img = decode(&std::fs::read(own(&app, &file)?).map_err(err)?)?.0;
    clipboard::set_image(&img)
}

/// Opens a web address in the default browser, and nothing else.
#[tauri::command(async)]
pub fn link_open(url: String) -> Res<()> {
    if url.starts_with("https://") || url.starts_with("http://") { crate::dock::open_uri(&url) } else { Err("That is not a web address.".into()) }
}

/// Saves a board as a folder of pictures with a page that shows them. Nothing already there is replaced.
#[tauri::command(async)]
pub fn board_export(app: AppHandle, board: String, into: String) -> Res<String> {
    let store = app.state::<Store>();
    let name = store.records("board")?.into_iter().find(|b| b["id"] == board.as_str()).and_then(|b| b["name"].as_str().map(String::from)).ok_or("no such board")?;
    let mut pins: Vec<_> = store.records("pin")?.into_iter().filter(|p| p["board"] == board.as_str()).collect();
    pins.sort_by(|a, b| a["order"].as_f64().partial_cmp(&b["order"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
    let clean = |s: &str| s.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '-' } else { c }).collect::<String>().trim_matches(['.', ' ']).chars().take(80).collect::<String>();
    let base = Some(clean(&name)).filter(|n| !n.is_empty()).unwrap_or("Board".into());
    let out = (1..).map(|i| Path::new(&into).join(if i == 1 { base.clone() } else { format!("{base} {i}") })).find(|p| !p.exists()).unwrap();
    std::fs::create_dir(&out).map_err(err)?;
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;");
    let mut cards = String::new();
    for (i, p) in pins.iter().enumerate() {
        let Ok(src) = own(&app, p["file"].as_str().unwrap_or("")) else { continue };
        let note = p["note"].as_str().unwrap_or("");
        let short = clean(&note.chars().take(40).collect::<String>());
        let file = format!("{:03}{}{}.{}", i + 1, if short.is_empty() { "" } else { " " }, short, src.extension().unwrap_or_default().to_string_lossy());
        std::fs::copy(&src, out.join(&file)).map_err(err)?;
        let tags: Vec<String> = p["tags"].as_array().into_iter().flatten().filter_map(|t| t.as_str()).map(|t| format!("<i>{}</i>", esc(t))).collect();
        let link = p["source"].as_str().filter(|s| s.starts_with("http")).map(|s| format!("<a href=\"{}\">Source</a>", esc(s))).unwrap_or_default();
        cards += &format!("<figure><img src=\"{}\" loading=\"lazy\"><figcaption>{}<p>{} {link}</p></figcaption></figure>\n", http::encode(&file), esc(note), tags.join(" "));
    }
    let html = format!("<!doctype html><meta charset=\"utf-8\"><title>{0}</title><style>body{{font:15px/1.5 system-ui;margin:40px;background:#16131c;color:#eee}}main{{columns:260px;column-gap:18px}}figure{{break-inside:avoid;margin:0 0 18px}}img{{width:100%;border-radius:14px;display:block}}figcaption{{padding:8px 4px;white-space:pre-wrap}}p{{margin:2px 0;color:#aaa}}a{{color:inherit}}</style><h1>{0}</h1><main>\n{cards}</main>\n", esc(&name));
    std::fs::write(out.join("index.html"), html).map_err(err)?;
    Ok(text(&out))
}

/// Removes copies nothing refers to any more. Only ever looks inside AURA's own folder, and leaves recent files
/// alone because an undo may still bring them back.
pub fn tidy(app: &AppHandle) -> Res<()> {
    let d = dir(app)?;
    let used: String = {
        let store = app.state::<Store>();
        let db = store.db.lock();
        let mut q = db.prepare("SELECT json FROM records WHERE kind IN ('pin','plan','edit','widget') UNION ALL SELECT doc FROM canvases").map_err(err)?;
        let rows = q.query_map([], |r| r.get::<_, String>(0)).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?.concat()
    };
    for e in std::fs::read_dir(&d).map_err(err)?.chain(std::fs::read_dir(d.join("t")).map_err(err)?).flatten() {
        let old = e.metadata().ok().and_then(|m| m.created().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|a| a > Duration::from_secs(2 * 86400));
        let stem = e.path().file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        if old && e.path().is_file() && !used.contains(&stem) {
            let _ = std::fs::remove_file(e.path());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finds_the_pictures_on_a_page() {
        let (title, links) = page(
            r#"<html><head><title>Blue &amp; gold</title><meta property="og:image" content="/big.jpg?a=1&amp;b=2"></head>
            <img alt="x" data-src='later.webp' src="data:image/gif;base64,AA"><img src=plain.png><img src="logo.svg">
            <img srcset="s.jpg 320w, l.jpg 1600w" src="s.jpg"><é>"#,
        );
        assert_eq!(title, "Blue & gold");
        assert_eq!(links, ["/big.jpg?a=1&b=2", "later.webp", "plain.png", "l.jpg"]);
        assert_eq!(http::absolute("https://a.test/x/page", "../big.jpg").as_deref(), Some("https://a.test/big.jpg"));
        assert_eq!(http::absolute("https://a.test/", "javascript:alert(1)"), None);
    }
    #[test]
    fn transparency_becomes_white_in_jpeg() {
        let img = DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(16, 16, image::Rgba([255, 0, 0, 0])));
        let back = decode(&encode(&img, ImageFormat::Jpeg).unwrap()).unwrap().0.to_rgb8();
        assert!(back.get_pixel(8, 8).0.iter().all(|c| *c > 250));
    }
}
