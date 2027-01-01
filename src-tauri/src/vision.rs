//! Background removal and upscaling. The networks run on this PC through Windows' own machine learning runtime, on
//! the graphics card when there is one. No picture is ever sent anywhere.

use crate::pictures::{self, Pic};
use crate::store::{err, Res};
use crate::http;
use image::{imageops, DynamicImage, GrayImage, ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};
use parking_lot::Mutex;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager};
use windows::core::{Interface, HSTRING};
use windows::AI::MachineLearning::*;

const TILE: usize = 192;
const EDGE: usize = 14;
/// Larger results take minutes and gigabytes.
const MOST: u64 = 64_000_000;

/// The sharper cut-out network, fetched only when asked for.
const FINE: (&str, &str, u64) = (
    "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx",
    "60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a",
    178_648_008,
);

static JOB: AtomicU64 = AtomicU64::new(0);
static ONE: Mutex<()> = Mutex::new(());

struct Net {
    session: LearningModelSession,
    input: HSTRING,
    output: HSTRING,
}

impl Net {
    fn open(path: &Path, device: LearningModelDeviceKind) -> Res<Self> {
        let model = LearningModel::LoadFromFilePath(&HSTRING::from(path.as_os_str())).map_err(err)?;
        let name = |v: windows::core::Result<ILearningModelFeatureDescriptor>| v.and_then(|f| f.Name()).map_err(err);
        let input = name(model.InputFeatures().and_then(|f| f.GetAt(0)))?;
        let output = name(model.OutputFeatures().and_then(|f| f.GetAt(0)))?;
        let device = LearningModelDevice::Create(device).map_err(err)?;
        Ok(Net { session: LearningModelSession::CreateFromModelOnDevice(&model, &device).map_err(err)?, input, output })
    }

    fn run(&self, side: usize, data: &[f32]) -> Res<Vec<f32>> {
        let shape: Vec<i64> = vec![1, 3, side as i64, side as i64];
        let t = TensorFloat::CreateFromArray(&windows_collections::IIterable::from(shape), data).map_err(err)?;
        let b = LearningModelBinding::CreateFromSession(&self.session).map_err(err)?;
        b.Bind(&self.input, &t).map_err(err)?;
        let out = self.session.Evaluate(&b, &HSTRING::new()).and_then(|r| r.Outputs()).and_then(|o| o.Lookup(&self.output)).map_err(err)?;
        let v = out.cast::<TensorFloat>().and_then(|t| t.GetAsVectorView()).map_err(err)?;
        let mut all = vec![0f32; v.Size().map_err(err)? as usize];
        let mut at = 0;
        while at < all.len() {
            match v.GetMany(at as u32, &mut all[at..]).map_err(err)? {
                0 => return Err("The result could not be read.".into()),
                n => at += n as usize,
            }
        }
        Ok(all)
    }
}

/// Tries the graphics card, then the processor: an old or busy card can refuse a network.
fn with_net<T>(path: &Path, f: impl Fn(&Net) -> Res<T>) -> Res<T> {
    let mut last = String::new();
    for d in [LearningModelDeviceKind::DirectXHighPerformance, LearningModelDeviceKind::Cpu] {
        match Net::open(path, d).and_then(|n| f(&n)) {
            Err(e) if e != STOPPED => last = e,
            r => return r,
        }
    }
    Err(last)
}
const STOPPED: &str = "Stopped.";

// Background -----------------------------------------------------------------------------------------------

fn planes(img: &RgbImage, mean: [f32; 3], dev: [f32; 3]) -> Vec<f32> {
    let n = (img.width() * img.height()) as usize;
    let mut v = vec![0f32; n * 3];
    for (i, p) in img.pixels().enumerate() {
        for c in 0..3 {
            v[c * n + i] = (p[c] as f32 / 255.0 - mean[c]) / dev[c];
        }
    }
    v
}

/// Mean over a square around every pixel, in time that does not depend on its size.
fn smooth(v: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let pass = |v: &[f32], n: usize, lines: usize, at: &dyn Fn(usize, usize) -> usize| {
        let mut out = vec![0f32; v.len()];
        for l in 0..lines {
            let (mut sum, mut count) = (0f64, 0usize);
            for i in 0..r.min(n) {
                sum += v[at(l, i)] as f64;
                count += 1;
            }
            for i in 0..n {
                if i + r < n {
                    sum += v[at(l, i + r)] as f64;
                    count += 1;
                }
                if i > r {
                    sum -= v[at(l, i - r - 1)] as f64;
                    count -= 1;
                }
                out[at(l, i)] = (sum / count as f64) as f32;
            }
        }
        out
    };
    let a = pass(v, w, h, &|l, i| l * w + i);
    pass(&a, h, w, &|l, i| i * w + l)
}

/// The network answers at 320 or 1024 pixels. This moves the soft edge of its answer onto the edges in the picture
/// (a guided filter), so hair and outlines are followed rather than blurred over.
fn guide(luma: &[f32], rough: &[f32], w: usize, h: usize, r: usize, eps: f32) -> (Vec<f32>, Vec<f32>) {
    let mul = |a: &[f32], b: &[f32]| a.iter().zip(b).map(|(x, y)| x * y).collect::<Vec<_>>();
    let (mi, mp) = (smooth(luma, w, h, r), smooth(rough, w, h, r));
    let (ii, ip) = (smooth(&mul(luma, luma), w, h, r), smooth(&mul(luma, rough), w, h, r));
    let (mut a, mut b) = (vec![0f32; w * h], vec![0f32; w * h]);
    for i in 0..w * h {
        a[i] = (ip[i] - mi[i] * mp[i]) / (ii[i] - mi[i] * mi[i] + eps);
        b[i] = mp[i] - a[i] * mi[i];
    }
    (smooth(&a, w, h, r), smooth(&b, w, h, r))
}

fn floats(v: &[f32], w: u32, h: u32, tw: u32, th: u32) -> Vec<f32> {
    let img: image::ImageBuffer<image::Luma<f32>, Vec<f32>> = image::ImageBuffer::from_raw(w, h, v.to_vec()).unwrap();
    imageops::resize(&img, tw, th, imageops::Triangle).into_raw()
}

fn cut_out(net: &Net, fine: bool, img: &DynamicImage) -> Res<RgbaImage> {
    let side: u32 = if fine { 1024 } else { 320 };
    let small = img.resize_exact(side, side, imageops::Triangle).to_rgb8();
    let data = if fine { planes(&small, [0.5; 3], [1.0; 3]) } else { planes(&small, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) };
    let out = net.run(side as usize, &data)?;
    let out = &out[..(side * side) as usize];
    let (lo, hi) = out.iter().fold((f32::MAX, f32::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
    if !(hi - lo).is_finite() || hi < 0.3 {
        return Err("No clear subject was found in that picture.".into());
    }
    let mask: Vec<f32> = out.iter().map(|v| (v - lo) / (hi - lo)).collect();

    let (w, h) = (img.width(), img.height());
    // Work at a moderate size, then apply the result to every pixel of the original.
    let k = (1400.0 / w.max(h) as f64).min(1.0);
    let (mw, mh) = (((w as f64 * k) as u32).max(1), ((h as f64 * k) as u32).max(1));
    let mid = img.resize_exact(mw, mh, imageops::Triangle).to_rgb8();
    let luma: Vec<f32> = mid.pixels().map(|p| (0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32) / 255.0).collect();
    let rough = floats(&mask, side, side, mw, mh);
    let r = (mw.max(mh) / if fine { 180 } else { 90 }).max(2) as usize;
    let (a, b) = guide(&luma, &rough, mw as usize, mh as usize, r, 2e-4);
    let (a, b, rough) = (floats(&a, mw, mh, w, h), floats(&b, mw, mh, w, h), floats(&rough, mw, mh, w, h));

    // Edge pixels are a mix of subject and background. Take their colour from the subject nearby, or a rim of the
    // old background would show on a new one.
    let (mwu, mhu) = (mw as usize, mh as usize);
    let solid: Vec<f32> = rough_to(&rough, w, h, mw, mh).iter().map(|v| if *v > 0.95 { 1.0 } else { 0.0 }).collect();
    let weight = smooth(&solid, mwu, mhu, r * 2);
    let near: Vec<Vec<f32>> = (0..3).map(|c| smooth(&mid.pixels().zip(&solid).map(|(p, s)| p[c] as f32 * s).collect::<Vec<_>>(), mwu, mhu, r * 2)).collect();

    let src = img.to_rgba8();
    Ok(RgbaImage::from_fn(w, h, |x, y| {
        let i = (y * w + x) as usize;
        let p = src.get_pixel(x, y).0;
        let l = (0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32) / 255.0;
        // Far from an edge the network is sure, and the filter would only add texture.
        let sure = ((rough[i] - 0.5).abs() * 2.0).powi(6);
        let v = (a[i] * l + b[i]) * (1.0 - sure) + rough[i] * sure;
        let t = ((v - 0.12) / 0.76).clamp(0.0, 1.0);
        let alpha = t * t * (3.0 - 2.0 * t);
        let mut c = [p[0] as f32, p[1] as f32, p[2] as f32];
        if alpha > 0.0 && alpha < 0.98 {
            let j = ((y as usize * mhu / h as usize) * mwu) + x as usize * mwu / w as usize;
            if weight[j] > 0.02 {
                for k in 0..3 {
                    c[k] = c[k] * alpha + near[k][j] / weight[j] * (1.0 - alpha);
                }
            }
        }
        Rgba([c[0] as u8, c[1] as u8, c[2] as u8, (alpha * p[3] as f32) as u8])
    }))
}

fn rough_to(v: &[f32], w: u32, h: u32, tw: u32, th: u32) -> Vec<f32> {
    if (w, h) == (tw, th) { v.to_vec() } else { floats(v, w, h, tw, th) }
}

// Upscaling ------------------------------------------------------------------------------------------------

/// Four times larger, a tile at a time. Tiles overlap and only their middles are used, so no seams show.
fn enlarge(net: &Net, img: &RgbImage, mut step: impl FnMut(f32) -> Res<()>) -> Res<RgbImage> {
    let (w, h) = (img.width() as usize, img.height() as usize);
    let inner = TILE - EDGE * 2;
    let (nx, ny) = (w.div_ceil(inner), h.div_ceil(inner));
    let mut out = RgbImage::new(w as u32 * 4, h as u32 * 4);
    let mirror = |i: isize, n: usize| -> u32 {
        let n = n as isize;
        let i = if i < 0 { -i } else if i >= n { 2 * n - 2 - i } else { i };
        i.clamp(0, n - 1) as u32
    };
    for ty in 0..ny {
        for tx in 0..nx {
            let (x0, y0) = (tx * inner, ty * inner);
            let tile = RgbImage::from_fn(TILE as u32, TILE as u32, |x, y| {
                *img.get_pixel(mirror(x0 as isize + x as isize - EDGE as isize, w), mirror(y0 as isize + y as isize - EDGE as isize, h))
            });
            let v = net.run(TILE, &planes(&tile, [0.0; 3], [1.0; 3]))?;
            let side = TILE * 4;
            for y in 0..(inner.min(h - y0)) * 4 {
                for x in 0..(inner.min(w - x0)) * 4 {
                    let i = (y + EDGE * 4) * side + x + EDGE * 4;
                    let c = |k: usize| (v[k * side * side + i].clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                    out.put_pixel((x0 * 4 + x) as u32, (y0 * 4 + y) as u32, Rgb([c(0), c(1), c(2)]));
                }
            }
            step((ty * nx + tx + 1) as f32 / (nx * ny) as f32)?;
        }
    }
    Ok(out)
}

fn upscale(net: &Net, img: &DynamicImage, times: u32, step: impl FnMut(f32) -> Res<()>) -> Res<DynamicImage> {
    let (w, h) = (img.width() * times, img.height() * times);
    let mut big = enlarge(net, &img.to_rgb8(), step)?;
    if times < 4 {
        big = imageops::resize(&big, w, h, imageops::Lanczos3);
    }
    if !img.color().has_alpha() {
        return Ok(DynamicImage::ImageRgb8(big));
    }
    let alpha: GrayImage = image::ImageBuffer::from_raw(img.width(), img.height(), img.to_rgba8().pixels().map(|p| p[3]).collect()).unwrap();
    let alpha = imageops::resize(&alpha, w, h, imageops::CatmullRom);
    Ok(DynamicImage::ImageRgba8(RgbaImage::from_fn(w, h, |x, y| {
        let [r, g, b] = big.get_pixel(x, y).0;
        Rgba([r, g, b, alpha.get_pixel(x, y)[0]])
    })))
}

// Commands -------------------------------------------------------------------------------------------------

fn bundled(app: &AppHandle, name: &str) -> Res<PathBuf> {
    Ok(app.path().resource_dir().map_err(err)?.join("models").join(name))
}
fn fine_path(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_local_data_dir().map_err(err)?.join("models").join("cutout-fine.onnx"))
}

#[derive(Serialize, Clone)]
struct Progress<'a> {
    what: &'a str,
    done: f32,
}

/// `cutout`, `cutout-fine`, `upscale2` or `upscale4`. The result is kept beside AURA's other pictures; the
/// original is never changed.
#[tauri::command(async)]
pub fn image_process(app: AppHandle, file: String, op: String) -> Res<Pic> {
    let job = JOB.fetch_add(1, Ordering::SeqCst) + 1;
    let _one = ONE.lock();
    let src = pictures::decode(&std::fs::read(pictures::own(&app, &file)?).map_err(err)?)?.0;
    let step = |done: f32| {
        let _ = app.emit("image:progress", Progress { what: "work", done });
        if JOB.load(Ordering::SeqCst) == job { Ok(()) } else { Err(STOPPED.to_string()) }
    };
    let out = match op.as_str() {
        "cutout" | "cutout-fine" => {
            let fine = op == "cutout-fine";
            if src.width() as u64 * src.height() as u64 > MOST {
                return Err("That picture is too large to cut out. 64 megapixels is the most.".into());
            }
            let path = if fine { fine_path(&app)? } else { bundled(&app, "cutout.onnx")? };
            DynamicImage::ImageRgba8(with_net(&path, |n| cut_out(n, fine, &src))?)
        }
        "upscale2" | "upscale4" => {
            let times = if op == "upscale2" { 2 } else { 4 };
            let px = src.width() as u64 * src.height() as u64;
            // The network always makes four times, so that is what has to fit in memory.
            if px * 16 > MOST * 4 || px * times as u64 * times as u64 > MOST {
                return Err(format!("The result would be too large. The picture is {} by {} already.", src.width(), src.height()));
            }
            with_net(&bundled(&app, "upscale.onnx")?, |n| upscale(n, &src, times, step))?
        }
        _ => return Err("unknown tool".into()),
    };
    step(1.0)?;
    pictures::keep_decoded(&app, &pictures::encode(&out, ImageFormat::Png)?, &out, ImageFormat::Png)
}

#[tauri::command]
pub fn image_stop() {
    JOB.fetch_add(1, Ordering::SeqCst);
}

#[derive(Serialize)]
pub struct Models {
    fine: bool,
    mb: u64,
}
#[tauri::command(async)]
pub fn image_models(app: AppHandle) -> Res<Models> {
    Ok(Models { fine: fine_path(&app)?.is_file(), mb: FINE.2 >> 20 })
}

/// Fetches the sharper network. The file must match a fixed checksum before it is used.
#[tauri::command(async)]
pub fn image_model_get(app: AppHandle) -> Res<()> {
    use std::io::Write;
    use windows::Win32::Security::Cryptography::*;
    let job = JOB.fetch_add(1, Ordering::SeqCst) + 1;
    let path = fine_path(&app)?;
    std::fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
    let tmp = path.with_extension("part");
    let mut all = std::fs::File::create(&tmp).map_err(err)?;
    let mut hash = BCRYPT_HASH_HANDLE::default();
    unsafe { BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &mut hash, None, None, 0).ok().map_err(err)? };
    let mut told = 0;
    let got = http::stream(FINE.0, |piece, done, _| {
        all.write_all(piece).map_err(err)?;
        unsafe { BCryptHashData(hash, piece, 0).ok().map_err(err)? };
        if done - told > 1 << 20 {
            told = done;
            let _ = app.emit("image:progress", Progress { what: "download", done: done as f32 / FINE.2 as f32 });
        }
        Ok(done <= FINE.2 && JOB.load(Ordering::SeqCst) == job)
    });
    drop(all);
    let mut sum = [0u8; 32];
    unsafe {
        let _ = BCryptFinishHash(hash, &mut sum, 0);
        let _ = BCryptDestroyHash(hash);
    }
    let right = sum.iter().map(|b| format!("{b:02x}")).collect::<String>() == FINE.1;
    if got.is_err() || !right {
        let _ = std::fs::remove_file(&tmp);
        got?;
        return Err("The download did not match what was expected, so it was thrown away. Try again.".into());
    }
    std::fs::rename(tmp, path).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoothing_keeps_a_flat_area_flat() {
        assert!(smooth(&vec![0.4; 70], 10, 7, 3).iter().all(|v| (v - 0.4).abs() < 1e-5));
        let mut v = vec![0.0; 25];
        v[12] = 9.0;
        assert!((smooth(&v, 5, 5, 1)[12] - 1.0).abs() < 1e-5);
    }

    /// AURA_PICTURE=in.jpg AURA_OUT=dir AURA_FINE=model cargo test -r pictures_by_hand -- --ignored --nocapture
    #[test]
    #[ignore]
    fn pictures_by_hand() {
        let var = |k: &str| std::env::var(k).unwrap();
        let img = pictures::decode(&std::fs::read(var("AURA_PICTURE")).unwrap()).unwrap().0;
        let out = PathBuf::from(var("AURA_OUT"));
        for (dev, d) in [("gpu", LearningModelDeviceKind::DirectXHighPerformance), ("cpu", LearningModelDeviceKind::Cpu)] {
            let t = std::time::Instant::now();
            let n = Net::open(Path::new("resources/models/cutout.onnx"), d).unwrap();
            cut_out(&n, false, &img).unwrap().save(out.join(format!("cut-{dev}.png"))).unwrap();
            println!("cutout {dev} {:.2}s", t.elapsed().as_secs_f32());
            let t = std::time::Instant::now();
            let n = Net::open(Path::new("resources/models/upscale.onnx"), d).unwrap();
            let small = img.thumbnail(400, 400);
            upscale(&n, &small, 4, |_| Ok(())).unwrap().save(out.join(format!("up-{dev}.png"))).unwrap();
            println!("upscale {dev} {}x{} {:.2}s", small.width(), small.height(), t.elapsed().as_secs_f32());
        }
        if let Ok(f) = std::env::var("AURA_FINE") {
            let t = std::time::Instant::now();
            let n = Net::open(Path::new(&f), LearningModelDeviceKind::DirectXHighPerformance).unwrap();
            cut_out(&n, true, &img).unwrap().save(out.join("cut-fine.png")).unwrap();
            println!("fine {:.2}s", t.elapsed().as_secs_f32());
        }
    }
}
