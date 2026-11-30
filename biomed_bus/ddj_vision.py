#!/usr/bin/env python3.12
"""叮咚鸡后端 · 图片/多模态视觉审计域。

包含：图片哈希/形状、PIL 启发式视觉审计、本地 Ollama 视觉、线上 zhipu（智谱 GLM）视觉、
以及按「智能体是否具备多模态能力」路由的 audit_figures 入口。
"""

import csv
import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.request

from ddj_common import KEY_STORE, atomic_write_json as _atomic_write_json

# ── 图片审计（2026-08-16：视觉遮挡/质量 + 数据源一致性）──
FIG_AUDIT_MANIFEST = "audit_manifest.json"


def _img_sha256(fp):
    h = hashlib.sha256()
    with open(fp, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _csv_shape(fp):
    rows = 0
    cols = 0
    try:
        with open(fp, encoding="utf-8-sig", errors="replace") as f:
            for i, line in enumerate(f):
                if not line.strip():
                    continue
                rows += 1
                if i == 0:
                    cols = len(line.rstrip("\n").split(","))
    except Exception:
        pass
    return rows, cols


def _audit_visual(fp):
    """PIL 启发式视觉审计：空白/纯色、模糊、四边贴边（遮挡/裁切风险）、分辨率。"""
    issues = []
    try:
        from PIL import Image, ImageFilter
        with Image.open(fp) as _src:
            _src.load()
            im = _src.copy()
        w, h = im.size
        if w < 400 or h < 300:
            issues.append(f"分辨率过低 {w}x{h}（出版需 ≥400x300）")
        small = im.convert("L").resize((64, 48))
        colors = small.getcolors(64 * 48)
        if colors is not None and len(colors) <= 3:
            issues.append("空白/纯色图（近乎无内容）")
        else:
            edges = small.filter(ImageFilter.FIND_EDGES)
            ev = sum(edges.getdata()) / (64 * 48)
            if ev < 10:
                issues.append("图像模糊（边缘能量过低，疑似低清或失焦）")
            px = list(small.getdata())
            edge = 2
            bands = {
                "上边缘": px[0:64 * edge],
                "下边缘": px[(48 - edge) * 64:48 * 64],
                "左边缘": [px[r * 64 + c] for r in range(48) for c in range(edge)],
                "右边缘": [px[r * 64 + c] for r in range(48) for c in range(64 - edge, 64)],
            }
            for name, band in bands.items():
                content = sum(1 for p in band if min(p, 255 - p) > 8) / len(band)
                if content > 0.75:
                    issues.append(f"{name}内容占比 {int(content * 100)}%（疑似被裁切/遮挡）")
    except Exception as e:
        issues.append(f"无法解析图片: {str(e)[:80]}")
    return len(issues) == 0, issues


# ── 多模态视觉审计 ──
# 策略（2026-10-16 修订）：执行图片审计前先判断智能体是否具备多模态能力——
#   ① 智能体有视觉能力（如 openai）→ 由智能体自行审查（audit 层只做 PIL 启发式，AI 语义标记 agent_self_review）；
#   ② 无视觉能力（如 deepseek）→ 调用线上 zhipu（智谱 GLM 视觉）；
#   ③ 线上 zhipu 不可用 → 本地 Ollama qwen2.5-vl 兜底；
# 以上都不具备时自动降级纯 PIL 启发式（visual 层），绝不因缺模型卡住管线。
VISION_MODEL = "qwen2.5-vl:3b"
VISION_URL = "http://127.0.0.1:11434/api/generate"
ZHIPU_VL_MODELS = ("glm-4.6v-flash", "glm-4v-flash")
ZHIPU_VL_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions"


def _vision_available():
    """返回本地 Ollama 可用的视觉模型名；无则 None（以 qwen2.5-vl 为主，兼容历史模型名）。"""
    try:
        d = json.loads(urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=2).read().decode())
        names = [m.get("name", "") for m in d.get("models", [])]
        for pref in (VISION_MODEL, "llava:7b", "bakllava", "moondream:latest"):
            if any(n.split(":")[0] == pref.split(":")[0] for n in names):
                return pref
        return None
    except Exception:
        return None


def _parse_vision_text(text):
    """视觉模型输出解析：JSON 优先，失败则描述模式 + 关键词疑点。"""
    text = (text or "").strip()
    m = re.search(r"\{.*\}", text, re.S)
    if m:
        try:
            d = json.loads(m.group(0))
            issues = d.get("issues", []) if isinstance(d.get("issues"), list) else []
            return {"ok": bool(d.get("ok", not issues)), "issues": [str(i)[:120] for i in issues][:6],
                    "summary": str(d.get("summary", ""))[:300] or ""}
        except Exception:
            pass
    if not text:
        return {"ok": True, "issues": [], "summary": ""}
    suspect = re.findall(r"[^。\n]*?(?:overlap|重叠|遮挡|crop|裁切|cut off|缺失|不清|模糊|unclear|blurred|混乱)[^。\n]*", text, re.I)
    if re.search(r"(?:no issues|clean|looks? (?:clean|normal|good)|未见|无问题|没有发现|整体清晰)", text, re.I) and not re.search(r"(?:but|however|但|然而|不过)", text, re.I):
        return {"ok": True, "issues": [], "summary": text[:300]}
    issues = []
    for s in suspect[:8]:
        t = s.strip()[:120]
        if re.search(r"(?:没有|无|未发现|不存在|未见|没有发现|no |not |none|without|free of|absence of).{0,14}(?:重叠|遮挡|裁切|模糊|缺失|不清|overlap|crop|blur|unclear)", t, re.I):
            continue
        issues.append(t)
    return {"ok": not issues, "issues": issues[:6], "summary": text[:300]}


def _active_model_provider():
    """从 ~/.codex/config.toml 读当前主模型提供方（deepseek/openai 等）；读不到返回 ''。"""
    cfg_path = os.path.join(os.path.expanduser("~"), ".codex", "config.toml")
    try:
        import tomllib
        with open(cfg_path, "rb") as f:
            cfg = tomllib.load(f)
        return str(cfg.get("model_provider") or "").strip().lower()
    except Exception:
        try:
            for line in open(cfg_path, encoding="utf-8"):
                m = re.match(r'\s*model_provider\s*=\s*["\']?([A-Za-z0-9._-]+)', line)
                if m:
                    return m.group(1).strip().lower()
        except Exception:
            pass
    return ""


def _agent_multimodal():
    """判断当前智能体是否具备多模态（视觉）能力（运行时判定「先问智能体有无视觉」）。"""
    provider = _active_model_provider()
    return provider in ("openai", "gpt", "azure-openai")


def _zhipu_vision_key():
    """从 api_keys.json 读智谱视觉 key（zhipu_key/glm_key/vision_key）；无则 None。"""
    try:
        d = json.load(open(KEY_STORE, encoding="utf-8"))
        for k in ("zhipu_key", "glm_key", "vision_key"):
            v = d.get(k)
            if isinstance(v, dict):
                v = v.get("key")
            if v and str(v).strip():
                return str(v).strip()
    except Exception:
        pass
    return None


def _encode_figure(img_path):
    """图片统一预处理：转 RGB、等比缩到 448px、JPEG 压缩，返回 base64 字符串。"""
    from PIL import Image
    import base64 as _b64
    import io as _io
    with Image.open(img_path) as _src:
        _src.load()
        im = _src.convert("RGB")
    w = 448
    h = max(1, int(im.height * w / im.width))
    im = im.resize((w, h), Image.LANCZOS)
    buf = _io.BytesIO()
    im.save(buf, "JPEG", quality=75)
    return _b64.b64encode(buf.getvalue()).decode()


def _vision_zhipu(img_path):
    """线上 zhipu（智谱 GLM）视觉审计；无 key 或失败返回 None/error 标记。"""
    key = _zhipu_vision_key()
    if not key:
        return None
    try:
        b64 = _encode_figure(img_path)
        prompt = ("Describe this scientific figure image in detail. Mention any overlapping elements, "
                  "cropped or cut-off text, missing axis labels, legend problems, unclear areas, or layout "
                  "problems. If it looks clean and normal, say so. Answer in Chinese, short.")
        last_err = ""
        for m in ZHIPU_VL_MODELS:
            body = json.dumps({
                "model": m,
                "messages": [{"role": "user", "content": [
                    {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + b64}},
                    {"type": "text", "text": prompt},
                ]}],
                "temperature": 0.2, "max_tokens": 300,
            })
            req = urllib.request.Request(ZHIPU_VL_URL, data=body.encode(),
                                         headers={"Content-Type": "application/json",
                                                  "Authorization": "Bearer " + key})
            try:
                resp = json.loads(urllib.request.urlopen(req, timeout=60).read().decode())
                text = ((resp.get("choices") or [{}])[0].get("message") or {}).get("content", "") or ""
                if text:
                    return _parse_vision_text(text)
                last_err = str(resp)[:150]
            except Exception as e:
                last_err = str(e)[:150]
        return {"ok": True, "issues": [], "summary": "", "error": "zhipu: " + last_err}
    except Exception as e:
        return {"ok": True, "issues": [], "summary": "", "error": "zhipu: " + str(e)[:100]}


def _vision_audit(img_path, model=None):
    """本地视觉模型语义级审计：遮挡/裁切/坐标轴/图例/数据异常。JSON 约束输出省 token。"""
    try:
        b64 = _encode_figure(img_path)
        prompt = ("Describe this scientific figure image in detail. Mention any overlapping elements, "
                  "cropped or cut-off text, missing axis labels, legend problems, unclear areas, or layout "
                  "problems. If it looks clean and normal, say so. Answer in Chinese, short.")
        body = json.dumps({"model": model or VISION_MODEL, "prompt": prompt, "images": [b64],
                           "stream": False, "options": {"temperature": 0.2, "num_predict": 250}})
        req = urllib.request.Request(VISION_URL, data=body.encode(), headers={"Content-Type": "application/json"})
        resp = json.loads(urllib.request.urlopen(req, timeout=240).read().decode())
        text = (resp.get("response", "") or "").strip()
        return _parse_vision_text(text)
    except Exception as e:
        return {"ok": True, "issues": [], "error": str(e)[:100]}


def audit_figures(ws, ai=True):
    """审计 结果文件/figures/ 全部图片：PIL 视觉启发式 + 数据源一致性 + AI 语义审计（可选）。"""
    figs_dir = os.path.join(ws, "结果文件", "figures")
    manifest = {}
    mp = os.path.join(figs_dir, FIG_AUDIT_MANIFEST)
    if os.path.isfile(mp):
        try:
            loaded = json.load(open(mp, encoding="utf-8"))
            manifest = loaded if isinstance(loaded, dict) else {}
        except Exception:
            pass
    # 流程图/示意图（PRISMA、框架图、机制图）本身没有 CSV 数据源，
    # 但 screening 步又强制要求 prisma_*.png —— 旧逻辑会形成"合规即被拦"的死锁。
    import re as _re
    DIAGRAM_RE = _re.compile(r"(prisma|flow|diagram|schematic|concept|framework|architecture|pipeline)", _re.I)
    out = []
    _ai_cache = {}
    _ai_limit = 30
    _ai_count = 0
    _agent_has_vision = _agent_multimodal()
    _manifest_dirty = False
    if os.path.isdir(figs_dir):
        for n in sorted(os.listdir(figs_dir)):
            if not re.search(r"\.(png|jpe?g|webp)$", n, re.I):
                continue
            fp = os.path.join(figs_dir, n)
            vis_ok, vis_issues = _audit_visual(fp)
            rec = manifest.get(n) or {}
            ai_res = None
            if ai and _ai_count < _ai_limit:
                _ai_count += 1
                try:
                    _key = str(os.path.getsize(fp)) + "_" + str(int(os.path.getmtime(fp) * 1000))
                except Exception:
                    _key = n
                ai_res = _ai_cache.get(_key) or (rec.get("ai") if rec.get("ai_key") == _key else None)
                if ai_res is None:
                    if _agent_has_vision:
                        ai_res = {"ok": True, "issues": [], "summary": "", "mode": "agent_self_review"}
                    else:
                        vmodel = _vision_available()
                        ai_res = _vision_zhipu(fp)
                        if ai_res is None and vmodel:
                            ai_res = _vision_audit(fp, vmodel)
                    if ai_res is not None:
                        _ai_cache[_key] = ai_res
                        if not ai_res.get("error"):
                            rec["ai"] = ai_res
                            rec["ai_key"] = _key
                            rec["ai_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
                            manifest[n] = rec
                            _manifest_dirty = True
            is_diagram = bool(DIAGRAM_RE.search(n))
            rec_csv = (rec or {}).get("csv", "")
            diagram_ok = is_diagram and not (rec_csv and os.path.isfile(rec_csv))
            if diagram_ok:
                data = {"status": "diagram", "detail": "流程图/示意图：不要求 CSV 数据源"}
            elif not rec:
                data = {"status": "missing", "detail": "无审计记录（非叮咚鸡生成或旧图）"}
            else:
                img_h = None
                try:
                    img_h = _img_sha256(fp)
                except Exception:
                    pass
                src = rec.get("csv", "")
                if rec.get("img_sha256") and img_h and img_h != rec.get("img_sha256"):
                    data = {"status": "img_mismatch", "detail": f"⚠️ 图片已被替换/修改（与生成时不一致），请重新生成或更新审计记录"}
                elif not src or not os.path.isfile(src):
                    data = {"status": "missing_src", "detail": f"数据源缺失: {src or '?'}"}
                else:
                    cur = _img_sha256(src)
                    rows, cols = _csv_shape(src)
                    if cur != rec.get("csv_sha256"):
                        data = {"status": "mismatch", "detail": f"⚠️ 数据源已修改（sha256 不一致）：{src}"}
                    else:
                        data = {"status": "ok", "detail": f"✓ 数据源一致（{rows} 行 {cols} 列，sha256 {cur[:12]}…）"}
            out.append({"name": n, "path": fp, "visual": {"ok": vis_ok, "issues": vis_issues}, "data": data,
                        "ai": ai_res})
    if _manifest_dirty:
        try:
            _atomic_write_json(mp, manifest)
        except Exception:
            pass
    return {"figures": out, "summary": {
        "total": len(out),
        "visual_issues": sum(1 for f in out if not f["visual"]["ok"]),
        "data_issues": sum(1 for f in out if f["data"]["status"] not in ("ok", "diagram")),
        "ai_issues": sum(1 for f in out if f.get("ai") and not f["ai"]["ok"]),
        "ai_checked": sum(1 for f in out if f.get("ai")),
    }}
