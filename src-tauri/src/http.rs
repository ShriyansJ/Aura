//! Small HTTPS client on top of Windows' own, so certificates and proxies follow the system.

use crate::store::{err, Res};
use windows::core::{Interface, HSTRING};
use windows::Foundation::Uri;
use windows::Storage::Streams::{Buffer, DataReader, IBuffer, IInputStream, InputStreamOptions, UnicodeEncoding};
use windows::Web::Http::Filters::{HttpBaseProtocolFilter, HttpCacheReadBehavior, HttpCacheWriteBehavior};
use windows::Web::Http::{HttpClient, HttpCompletionOption, HttpMethod, HttpRequestMessage, HttpResponseMessage, HttpStringContent};

/// Names a kind of program only. Nothing about this PC or its owner is ever sent.
const AGENT: &str = "desktop-client/1.0";

fn client() -> Res<HttpClient> {
    agent(HttpClient::new().map_err(err)?)
}

/// For answers that change by the minute or belong to one person: never read from the disk cache, never left in it.
fn private() -> Res<HttpClient> {
    let f = HttpBaseProtocolFilter::new().map_err(err)?;
    let c = f.CacheControl().map_err(err)?;
    c.SetReadBehavior(HttpCacheReadBehavior::NoCache).map_err(err)?;
    c.SetWriteBehavior(HttpCacheWriteBehavior::NoCache).map_err(err)?;
    agent(HttpClient::Create(&f).map_err(err)?)
}

fn agent(c: HttpClient) -> Res<HttpClient> {
    c.DefaultRequestHeaders().and_then(|h| h.UserAgent()).and_then(|a| a.ParseAdd(&HSTRING::from(AGENT))).map_err(err)?;
    Ok(c)
}

fn read(r: HttpResponseMessage) -> Res<(u16, String)> {
    let code = r.StatusCode().map_err(err)?.0 as u16;
    let text = r.Content().and_then(|c| c.ReadAsStringAsync()).and_then(|o| o.join()).map_err(err)?;
    Ok((code, text.to_string()))
}

pub fn get(url: &str) -> Res<(u16, String)> {
    let uri = Uri::CreateUri(&HSTRING::from(url)).map_err(err)?;
    read(client()?.GetAsync(&uri).and_then(|o| o.join()).map_err(err)?)
}

/// Downloads in pieces, handing each to `take` with the amount so far and the total when known. `take` returning
/// false stops it. Returns the media type.
pub fn stream(url: &str, mut take: impl FnMut(&[u8], u64, Option<u64>) -> Res<bool>) -> Res<String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("That is not a web address.".into());
    }
    let uri = Uri::CreateUri(&HSTRING::from(url)).map_err(|_| "That is not a web address.".to_string())?;
    let r = client()?
        .GetWithOptionAsync(&uri, HttpCompletionOption::ResponseHeadersRead)
        .and_then(|o| o.join())
        .map_err(|_| "Could not reach that address.".to_string())?;
    let code = r.StatusCode().map_err(err)?.0;
    if !(200..300).contains(&code) {
        return Err(format!("The website answered with an error ({code})."));
    }
    let content = r.Content().map_err(err)?;
    let headers = content.Headers().map_err(err)?;
    let kind = headers.ContentType().and_then(|t| t.MediaType()).map(|t| t.to_string()).unwrap_or_default();
    let total = headers.ContentLength().and_then(|l| l.Value()).ok().filter(|n| *n > 0);
    let input: IInputStream = content.ReadAsInputStreamAsync().and_then(|o| o.join()).map_err(err)?;
    let buffer: IBuffer = Buffer::Create(1 << 17).and_then(|b| b.cast()).map_err(err)?;
    let mut done = 0u64;
    loop {
        let got = input.ReadAsync(&buffer, 1 << 17, InputStreamOptions::Partial).and_then(|o| o.join()).map_err(err)?;
        let n = got.Length().map_err(err)? as usize;
        if n == 0 {
            return Ok(kind);
        }
        let mut piece = vec![0u8; n];
        DataReader::FromBuffer(&got).and_then(|d| d.ReadBytes(&mut piece)).map_err(err)?;
        done += n as u64;
        if !take(&piece, done, total)? {
            return Err("Stopped.".into());
        }
    }
}

pub fn get_bytes(url: &str, limit: u64) -> Res<(String, Vec<u8>)> {
    let mut all = vec![];
    let kind = stream(url, |piece, done, total| {
        if done > limit || total.is_some_and(|t| t > limit) {
            return Err(format!("That file is larger than {} MB.", limit >> 20));
        }
        all.extend_from_slice(piece);
        Ok(true)
    })?;
    Ok((kind, all))
}

/// `link` as seen from the page at `base`.
pub fn absolute(base: &str, link: &str) -> Option<String> {
    let u = Uri::CreateWithRelativeUri(&HSTRING::from(base), &HSTRING::from(link)).ok()?;
    Some(u.AbsoluteUri().ok()?.to_string()).filter(|u| u.starts_with("http"))
}

pub fn post_form(url: &str, fields: &[(&str, &str)]) -> Res<(u16, String)> {
    let uri = Uri::CreateUri(&HSTRING::from(url)).map_err(err)?;
    let body: Vec<String> = fields.iter().map(|(k, v)| format!("{}={}", encode(k), encode(v))).collect();
    let body = HttpStringContent::CreateFromStringWithEncodingAndMediaType(
        &HSTRING::from(body.join("&")),
        UnicodeEncoding::Utf8,
        &HSTRING::from("application/x-www-form-urlencoded"),
    )
    .map_err(err)?;
    read(private()?.PostAsync(&uri, &body).and_then(|o| o.join()).map_err(err)?)
}

pub struct Reply {
    pub code: u16,
    pub text: String,
    /// Seconds the server asked to be left alone for.
    pub wait: Option<u64>,
}

/// A request on behalf of a signed-in person.
pub fn send(method: &str, url: &str, bearer: &str, json: Option<&str>) -> Res<Reply> {
    let uri = Uri::CreateUri(&HSTRING::from(url)).map_err(err)?;
    let verb = HttpMethod::Create(&HSTRING::from(method)).map_err(err)?;
    let q = HttpRequestMessage::Create(&verb, &uri).map_err(err)?;
    let head = q.Headers().map_err(err)?;
    head.TryAppendWithoutValidation(&HSTRING::from("Authorization"), &HSTRING::from(format!("Bearer {bearer}"))).map_err(err)?;
    if method != "GET" {
        let body = HttpStringContent::CreateFromStringWithEncodingAndMediaType(
            &HSTRING::from(json.unwrap_or("")),
            UnicodeEncoding::Utf8,
            &HSTRING::from("application/json"),
        )
        .map_err(err)?;
        q.SetContent(&body).map_err(err)?;
    }
    let r = private()?.SendRequestAsync(&q).and_then(|o| o.join()).map_err(err)?;
    let wait = r.Headers().and_then(|h| h.Lookup(&HSTRING::from("Retry-After"))).ok().and_then(|v| v.to_string().parse().ok());
    read(r).map(|(code, text)| Reply { code, text, wait })
}

/// Percent-encodes everything but unreserved characters.
pub fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}
