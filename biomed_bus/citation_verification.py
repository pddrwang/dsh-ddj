"""Project-scoped, fail-closed bibliographic verification. Not claim validation.

Only public citation metadata is sent to fixed Crossref/NCBI endpoints.
No model, credential, publisher URL, or manuscript body is sent upstream.
"""
import hashlib
import html
import json
from pathlib import Path
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

VERSION = 1
MAX_FILES = 200
MAX_REFERENCES = 1000
MAX_BYTES = 4 * 1024 * 1024
TTL = 24 * 3600
REPORT = '工程文件/citation_verification.json'
_NETWORK_LOCK = threading.Lock()
_LAST_REQUEST = 0.0
DOI = re.compile(r'10\.\d{4,9}/[^\s<>"\u3002]+', re.I)


def normalize(value):
    value = html.unescape(re.sub(r'<[^>]+>', '', str(value or '')))
    return ''.join(c for c in unicodedata.normalize('NFKC', value).casefold() if c.isalnum())


def doi(value):
    match = DOI.search(urllib.parse.unquote(str(value or '')))
    return match.group().rstrip('.,;]').lower() if match else ''


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def scoped(root, relative):
    root = Path(root).resolve()
    path = root / relative
    if root not in path.resolve().parents:
        raise ValueError('citation_path_outside_project')
    return path


def _ris(text):
    records, current = [], None
    for line in text.splitlines():
        match = re.match(r'^([A-Z0-9]{2})\s+-\s?(.*)$', line)
        if not match:
            continue
        tag, val = match.groups()
        if tag == 'TY':
            if current is not None:
                current['parse_issue'] = 'missing_ris_end'; records.append(current)
            current = {'authors': []}
        elif tag == 'ER':
            if current is not None:
                records.append(current)
            current = None
        elif current is not None:
            if tag in ('TI', 'T1'): current['title'] = val
            elif tag in ('AU', 'A1'): current['authors'].append(val.split(',')[0].strip())
            elif tag in ('PY', 'Y1'): current['year'] = val[:4]
            elif tag == 'DO': current['doi'] = doi(val)
            elif tag == 'PM' and re.fullmatch(r'\d+', val.strip()): current['pmid'] = val.strip()
            elif tag == 'UR':
                pmid = re.fullmatch(r'https?://pubmed\.ncbi\.nlm\.nih\.gov/(\d+)/?', val.strip())
                if pmid: current['pmid'] = pmid[1]
    if current is not None:
        current['parse_issue'] = 'missing_ris_end'; records.append(current)
    return records


def _manuscript(text):
    lines = text.splitlines()
    heading = next((i for i, line in enumerate(lines) if re.fullmatch(r'\s*#{0,6}\s*(?:References|Bibliography|参考文献|引用文献)\s*[:：]?\s*', line, re.I)), None)
    if heading is None:
        return [], ['reference_section_not_identified']
    body = '\n'.join(lines[:heading])
    references, issues = [], []
    for line in lines[heading + 1:]:
        if not line.strip(): continue
        if re.match(r'^#{1,6}\s+', line): break
        numbered = re.match(r'^\s*(?:\[(\d+)\]|(\d+)[.)、])\s*(.*)', line)
        # Numbered entries are the supported unambiguous manuscript format.
        if numbered:
            references.append({'number': int(numbered[1] or numbered[2]), 'raw': numbered[3]})
        elif references and line[:1].isspace():
            references[-1]['raw'] += ' ' + line.strip()
        else:
            issues.append('numbered_references_required')
            references.append({'raw': line.strip(), 'parse_issue': 'unnumbered_reference'})
    numbers = [r['number'] for r in references if 'number' in r]
    if not references: issues.append('empty_reference_section')
    if len(numbers) != len(set(numbers)): issues.append('duplicate_reference_number')
    if body.strip() and references and not re.search(r'\[[\d\s,，;\-–]+\]', body):
        issues.append('inline_citation_mapping_unconfirmed')
    for group in re.findall(r'\[([\d\s,，;\-–]+)\]', body):
        for part in re.split(r'[,，;]', group):
            bounds = re.split(r'[-–]', part.strip())
            if not all(v.strip().isdigit() for v in bounds) or len(bounds) > 2:
                issues.append('unparsed_inline_citation'); continue
            start, end = int(bounds[0]), int(bounds[-1])
            if not 0 < start <= end <= MAX_REFERENCES:
                issues.append('invalid_inline_citation_range'); continue
            if any(n not in numbers for n in range(start, end + 1)):
                issues.append('inline_citation_without_reference')
    if re.search(r'\[@|\([^()]*[A-Za-z\u4e00-\u9fff][^()]*\b(?:19|20)\d{2}[a-z]?\)', body):
        issues.append('author_date_or_citekey_mapping_not_supported')
    for item in references:
        if len(set(DOI.findall(item['raw']))) > 1:
            item['parse_issue'] = 'multiple_identifiers_in_reference'
        item['doi'] = doi(item['raw'])
        pmid = re.search(r'PMID\s*:?\s*(\d+)', item['raw'], re.I)
        if pmid: item['pmid'] = pmid[1]
    return references, sorted(set(issues))


def collect(workspace):
    root = Path(workspace).resolve()
    entries, issues, files = [], [], []
    candidates = set()
    library = set()
    for folder in ('结果文件', '工程文件', '手稿文书'):
        base = scoped(root, folder)
        if not base.is_dir(): continue
        for path in base.rglob('*'):
            suffix = path.suffix.lower()
            if suffix in ('.ris', '.bib'):
                # 文献库是"检索产物/解析索引"，不是稿件引用；不逐条跨库核验
                library.add(path)
            elif (folder == '手稿文书' or 'manuscript' in path.parts) and suffix in ('.md', '.txt', '.docx', '.pdf', '.doc'):
                candidates.add(path)
    # 2026-11-28 修复：此前会把**所有历史稿件版本**都送去核验（v1…v7 各一份 docx+md），
    # 旧稿的引用格式问题会永久堵住 citation 门（真实案例：ASD 干预研究停在文献检索步）。
    # 规则：跳过归档类目录；同一"稿件名+扩展名"只保留最高版本（_vN，缺省 0）。
    def _skip(path):
        parts = {p.lower() for p in path.parts}
        return bool(parts & {'archive', 'archived', '归档', 'deprecated', 'old', 'backup', '_bak', 'draft'})

    def _version(path):
        m = _re_version.search(path.stem)
        return int(m.group(1)) if m else 0

    def _stem_key(path):
        stem = path.stem.lower()
        stem = _re_version.sub('', stem)
        for token in ('_润色', '_humanized', '_final', '_中文译稿', '_en', '_zh', '_cn'):
            stem = stem.replace(token, '')
        return (_re_version.sub('', stem).strip('_- '), path.suffix.lower())

    import re as _re
    _re_version = _re.compile(r'_v(\d+)', _re.I)
    best = {}
    for path in candidates:
        if _skip(path):
            continue
        key = _stem_key(path)
        if key not in best or _version(path) > _version(best[key]):
            best[key] = path
    candidates = set(best.values())

    if len(candidates) > MAX_FILES:
        issues.append({'issue': 'file_limit_exceeded'})
    for path in sorted(candidates)[:MAX_FILES]:
        rel = str(path.relative_to(root))
        try:
            scoped(root, rel)
            if not path.is_file() or path.stat().st_size > MAX_BYTES:
                raise ValueError('citation_file_invalid_or_too_large')
            raw = path.read_bytes()
            files.append({'path': rel, 'sha256': hashlib.sha256(raw).hexdigest()})
            suffix = path.suffix.lower()
            if suffix == '.ris':
                refs = _ris(raw.decode('utf-8-sig'))
                if not refs: issues.append({'path': rel, 'issue': 'empty_or_invalid_ris'})
            elif suffix in ('.md', '.txt', '.docx'):
                if suffix == '.docx':
                    with zipfile.ZipFile(path) as archive:
                        member = archive.getinfo('word/document.xml')
                        if member.file_size > MAX_BYTES: raise ValueError('docx_xml_too_large')
                        xml = ET.fromstring(archive.read(member))
                        ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
                        text = '\n'.join(''.join(p.itertext()) for p in xml.findall('.//w:p', ns))
                else: text = raw.decode('utf-8-sig')
                refs, problems = _manuscript(text)
                issues.extend({'path': rel, 'issue': problem} for problem in problems)
            else:
                refs = []
                issues.append({'path': rel, 'issue': 'unsupported_reference_format'})
            for number, item in enumerate(refs, 1):
                item.update(source_path=rel, ordinal=number)
                item['id'] = digest({'path': rel, 'ordinal': number})[:20]
                entries.append(item)
        except (OSError, ValueError, UnicodeError, KeyError, zipfile.BadZipFile, ET.ParseError):
            issues.append({'path': rel, 'issue': 'unreadable_or_unsafe_reference_file'})
    if len(entries) > MAX_REFERENCES:
        issues.append({'issue': 'reference_limit_exceeded'})
    if not candidates and library:
        # 没有手稿时，允许直接核验检索库（RIS/BIB）本身，用于"写稿前先验库"
        for path in sorted(library):
            try:
                rel = str(path.relative_to(root))
                raw = path.read_bytes()
                files.append({'path': rel, 'sha256': hashlib.sha256(raw).hexdigest()})
                refs = _ris(raw.decode('utf-8-sig'))
                if not refs:
                    issues.append({'path': rel, 'issue': 'empty_or_invalid_ris'})
                for number, item in enumerate(refs, 1):
                    item.update(source_path=rel, ordinal=number)
                    item['id'] = digest({'path': rel, 'ordinal': number})[:20]
                    entries.append(item)
            except (OSError, ValueError, UnicodeError):
                issues.append({'path': str(path.relative_to(root)), 'issue': 'unreadable_or_unsafe_reference_file'})
        library = set()
    library_files = []
    for path in sorted(library):
        try:
            library_files.append({'path': str(path.relative_to(root)),
                                  'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
        except (OSError, ValueError):
            continue
    snapshot = {'files': files, 'issues': issues, 'entries': entries[:MAX_REFERENCES],
                'library_files': library_files, 'library_count': len(library_files),
                'policy_version': VERSION}
    snapshot['fingerprint'] = digest(snapshot)
    return snapshot


class ProviderError(Exception):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ProviderError('redirect_rejected')


class PublicProviders:
    def request(self, url):
        global _LAST_REQUEST
        target = urllib.parse.urlsplit(url)
        if target.scheme != 'https' or target.hostname not in {'api.crossref.org', 'eutils.ncbi.nlm.nih.gov'}:
            raise ProviderError('untrusted_provider_endpoint')
        with _NETWORK_LOCK:
            time.sleep(max(0, 1.1 - (time.monotonic() - _LAST_REQUEST)))
            _LAST_REQUEST = time.monotonic()
            request = urllib.request.Request(url, headers={'User-Agent': 'DingDongJi/2.4 citation-verification', 'Accept': 'application/json, application/xml'})
            try:
                with urllib.request.build_opener(_NoRedirect).open(request, timeout=12) as response:
                    body = response.read(MAX_BYTES + 1)
                if len(body) > MAX_BYTES: raise ProviderError('provider_response_too_large')
                return body
            except urllib.error.HTTPError as error:
                if error.code == 404: return None
                raise ProviderError('rate_limited' if error.code == 429 else 'provider_http_error') from None
            except (OSError, urllib.error.URLError, TimeoutError):
                raise ProviderError('provider_unavailable') from None

    def pubmed(self, citation):
        prefix = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'
        pmid = citation.get('pmid', '')
        if not pmid:
            query = citation.get('doi')
            term = query + '[AID]' if query else '"' + str(citation.get('title', '')).replace('"', '') + '"[Title]'
            body = self.request(prefix + 'esearch.fcgi?' + urllib.parse.urlencode({'db': 'pubmed', 'term': term, 'retmode': 'json', 'retmax': 5, 'tool': 'dingdongji'}))
            data = json.loads(body or b'{}')
            if 'esearchresult' not in data or 'ERROR' in data: raise ProviderError('invalid_provider_response')
            ids = data['esearchresult'].get('idlist', [])
            if not ids: return []
            pmid = ','.join(ids)
        body = self.request(prefix + 'efetch.fcgi?' + urllib.parse.urlencode({'db': 'pubmed', 'id': pmid, 'retmode': 'xml', 'tool': 'dingdongji'}))
        xml = ET.fromstring(body or b'<empty/>')
        if xml.find('.//ERROR') is not None: raise ProviderError('invalid_provider_response')
        records = []
        for article in xml.findall('.//PubmedArticle'):
            title = article.find('.//ArticleTitle')
            identity = article.findtext('.//MedlineCitation/PMID', '')
            flags = [x.text or '' for x in article.findall('.//PublicationType')]
            refs = [x.get('RefType', '') for x in article.findall('.//CommentsCorrections')]
            records.append({'doi': doi(next((x.text for x in article.findall('.//ArticleId') if x.get('IdType') == 'doi'), '')),
                            'pmid': identity, 'title': ''.join(title.itertext()) if title is not None else '',
                            'years': sorted(set(x.text for x in article.findall('.//JournalIssue/PubDate/Year') + article.findall('.//ArticleDate/Year') if x.text)),
                            'authors': [x.text or '' for x in article.findall('.//Author/LastName')],
                            'flagged': any('Retract' in x or 'Erratum' in x or 'ExpressionOfConcern' in x for x in flags + refs),
                            'url': 'https://pubmed.ncbi.nlm.nih.gov/' + identity + '/'})
        return records

    def crossref(self, citation):
        identifier = citation.get('doi')
        url = 'https://api.crossref.org/works/' + urllib.parse.quote(identifier, safe='') if identifier else 'https://api.crossref.org/works?' + urllib.parse.urlencode({'query.title': citation.get('title', ''), 'rows': 5})
        body = self.request(url)
        if body is None: return []
        data = json.loads(body)
        if data.get('status') != 'ok' or not isinstance(data.get('message'), dict): raise ProviderError('invalid_provider_response')
        items = [data['message']] if identifier else data['message'].get('items', [])
        result = []
        for item in items:
            years = []
            for key in ('published', 'published-print', 'published-online', 'issued'):
                parts = item.get(key, {}).get('date-parts', [])
                if parts and parts[0]: years.append(str(parts[0][0]))
            result.append({'doi': doi(item.get('DOI')), 'title': ' '.join(item.get('title') or []),
                           'authors': [a.get('family', '') for a in item.get('author', [])], 'years': sorted(set(years)),
                           'flagged': bool(item.get('update-to')) or bool(item.get('relation', {}).get('is-retracted-by')),
                           'url': 'https://api.crossref.org/works/' + urllib.parse.quote(str(item.get('DOI', '')), safe='')})
        return result


def _matches(citation, record):
    if citation.get('doi') and citation['doi'] != record.get('doi'): return False
    if citation.get('pmid') and record.get('pmid') and citation['pmid'] != record['pmid']: return False
    if citation.get('title') and normalize(citation['title']) != normalize(record.get('title')): return False
    if citation.get('year') and str(citation['year']) not in record.get('years', []): return False
    if citation.get('authors') and normalize(citation['authors'][0]) not in [normalize(a) for a in record.get('authors', [])]: return False
    if citation.get('raw'):
        text = normalize(citation['raw'])
        if not record.get('title') or normalize(record['title']) not in text: return False
        if not any(year in citation['raw'] for year in record.get('years', [])): return False
        if record.get('authors') and not any(normalize(a) in text for a in record['authors'][:1]): return False
    return bool(record.get('title') and (record.get('doi') or record.get('pmid')))


def verify_one(citation, providers=None):
    providers = providers or PublicProviders()
    result = {'citation': citation, 'status': 'needs_review', 'sources': [], 'checked_at': time.time()}
    if citation.get('parse_issue') or not (citation.get('doi') or citation.get('pmid') or citation.get('title')):
        result['reason'] = 'missing_identifier_or_unparsed_reference'; return result
    query = dict(citation)
    for provider in ('pubmed', 'crossref'):
        try:
            records = getattr(providers, provider)(query)
            matches = [r for r in records if _matches(citation, r)]
            # An exact PMID result may provide the DOI needed by Crossref.
            if provider == 'pubmed' and len(matches) == 1 and matches[0].get('doi') and not query.get('doi'):
                query['doi'] = matches[0]['doi']
            source = {'provider': provider, 'state': 'matched' if len(matches) == 1 else ('not_found' if not records else 'ambiguous' if len(matches) > 1 else 'conflict'), 'records': records}
            if len(matches) == 1: source['match'] = matches[0]
        except ProviderError as error:
            source = {'provider': provider, 'state': 'unavailable', 'reason': str(error)}
        except (ValueError, KeyError, TypeError, AttributeError, IndexError, ET.ParseError):
            source = {'provider': provider, 'state': 'unavailable', 'reason': 'provider_unavailable_or_invalid_response'}
        result['sources'].append(source)
    states = [s['state'] for s in result['sources']]
    if 'conflict' in states: result.update(status='conflict', reason='citation_metadata_mismatch')
    elif 'unavailable' in states: result.update(status='unavailable', reason='two_sources_required')
    elif 'not_found' in states: result.update(status='not_found', reason='insufficient_database_coverage')
    elif states == ['matched', 'matched']:
        a, b = [s['match'] for s in result['sources']]
        consistent = bool(a.get('doi') and a['doi'] == b.get('doi') and normalize(a['title']) == normalize(b['title']) and set(a['years']) & set(b['years']) and a['authors'] and b['authors'] and normalize(a['authors'][0]) == normalize(b['authors'][0]))
        if a.get('flagged') or b.get('flagged'): result.update(status='needs_review', reason='retraction_or_update_signal')
        elif consistent: result.update(status='verified', reason='two_database_metadata_agreement')
        else: result.update(status='conflict', reason='databases_disagree_or_metadata_incomplete')
    else: result['reason'] = 'ambiguous_reference'
    return result


def load_report(workspace):
    try:
        value = json.loads(scoped(workspace, REPORT).read_text(encoding='utf-8'))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError): return {}


def is_current(report, snapshot):
    try:
        return report.get('policy_version') == VERSION and report.get('fingerprint') == snapshot['fingerprint'] and 0 <= time.time() - float(report.get('finished_at', 0)) < TTL and not report.get('stale')
    except (ValueError, TypeError): return False


def view(result):
    """Compact per-citation projection for API/UI: drops raw provider payloads.

    This is presentation only.  ``passed`` remains derived from the full stored
    report, so a compacted view can never upgrade a citation to verified.
    """
    citation = result.get('citation', {}) if isinstance(result, dict) else {}
    def match(source):
        value = source.get('match')
        return value if isinstance(value, dict) else {}
    return {
        'id': citation.get('id', ''),
        'title': (citation.get('title') or str(citation.get('raw', ''))[:200]).strip(),
        'raw': str(citation.get('raw', ''))[:400],
        'doi': citation.get('doi', ''),
        'pmid': citation.get('pmid', ''),
        'year': str(citation.get('year', '') or ''),
        'authors': [a for a in (citation.get('authors') or [])[:3]],
        'file': citation.get('source_path', ''),
        'ordinal': citation.get('ordinal'),
        'parse_issue': citation.get('parse_issue', ''),
        'status': result.get('status', 'needs_review') if isinstance(result, dict) else 'needs_review',
        'reason': result.get('reason', '') if isinstance(result, dict) else '',
        'checked_at': result.get('checked_at') if isinstance(result, dict) else None,
        'sources': [{'provider': s.get('provider', ''), 'state': s.get('state', ''),
                     'reason': s.get('reason', ''),
                     'doi': match(s).get('doi', ''), 'url': match(s).get('url', ''),
                     'flagged': bool(match(s).get('flagged'))}
                    for s in result.get('sources', []) if isinstance(s, dict)] if isinstance(result, dict) else [],
    }


def audit(workspace, write_json, providers=None, cancelled=lambda: False, budget=90, force=False):
    snapshot = collect(workspace)
    prior = load_report(workspace)
    cache = {digest(r['citation']): r for r in prior.get('results', []) if isinstance(r, dict) and 'citation' in r and r.get('status') not in (None, 'pending') and isinstance(r.get('checked_at'), (int, float)) and 0 <= time.time() - r['checked_at'] < TTL} if prior.get('policy_version') == VERSION and isinstance(prior.get('results'), list) and not force else {}
    report = {**snapshot, 'results': [], 'started_at': time.time(), 'complete': True}
    for citation in snapshot['entries']:
        if cancelled(): return {'ok': False, 'error': 'citation_audit_cancelled'}
        if time.time() - report['started_at'] > budget:
            report['results'].append({'citation': citation, 'status': 'pending', 'reason': 'batch_budget_reached'})
            report['complete'] = False
            continue
        result = cache.get(digest(citation)) or verify_one(citation, providers)
        report['results'].append(result)
    report['finished_at'] = time.time()
    report['passed'] = bool(snapshot['entries']) and not snapshot['issues'] and report['complete'] and all(r['status'] == 'verified' for r in report['results'])
    report['counts'] = {state: sum(r['status'] == state for r in report['results']) for state in ('verified', 'conflict', 'unavailable', 'not_found', 'needs_review', 'pending')}
    report['stale'] = collect(workspace)['fingerprint'] != snapshot['fingerprint']
    if report['stale']: report['passed'] = False
    if cancelled(): return {'ok': False, 'error': 'citation_audit_cancelled'}
    write_json(scoped(workspace, REPORT), report)
    return {'ok': True, 'passed': report['passed'], 'counts': report['counts'], 'coverage_issues': report['issues'], 'report_path': REPORT, 'stale': report['stale']}
