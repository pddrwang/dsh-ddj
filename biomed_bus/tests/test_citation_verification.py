"""Citation verification tests use synthetic metadata only.

No live PubMed/Crossref request is made: every provider is a local fake, and
the HTTP endpoints are never started.  These tests pin the fail-closed rules
(every reference verified by two independent databases) and the parser guards.
"""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('ddj_citations', ROOT / 'citation_verification.py')
cv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cv)


def record(doi='10.1000/abc', pmid='123', title='Effect of X on Y', years=('2020',), authors=('Smith',), flagged=False):
    return {'doi': doi, 'pmid': pmid, 'title': title, 'years': list(years),
            'authors': list(authors), 'flagged': flagged, 'url': 'https://example.invalid/record'}


class FakeProviders:
    def __init__(self, pubmed=None, crossref=None):
        self._pubmed = pubmed if pubmed is not None else []
        self._crossref = crossref if crossref is not None else []
        self.calls = []

    def pubmed(self, citation):
        self.calls.append('pubmed')
        if isinstance(self._pubmed, Exception):
            raise self._pubmed
        return self._pubmed

    def crossref(self, citation):
        self.calls.append('crossref')
        if isinstance(self._crossref, Exception):
            raise self._crossref
        return self._crossref


MANUSCRIPT = """# Test manuscript

We reported an effect [1].

## References

[1] Smith J. Effect of X on Y. Journal of Testing. 2020. doi:10.1000/abc
"""


class CitationVerificationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, relative, text):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding='utf-8')
        return path

    def run_audit(self, providers):
        written = {}
        result = cv.audit(str(self.root), lambda p, v: written.update(path=str(p), value=v), providers=providers)
        return result, written

    # ── parsing / collection ──────────────────────────────────────

    def test_collect_parses_numbered_manuscript_and_hashes_files(self):
        self.write('手稿文书/manuscript.md', MANUSCRIPT)
        snapshot = cv.collect(str(self.root))
        self.assertEqual(len(snapshot['entries']), 1)
        entry = snapshot['entries'][0]
        self.assertEqual(entry['doi'], '10.1000/abc')
        self.assertEqual(entry['ordinal'], 1)
        self.assertEqual(entry['source_path'], '手稿文书/manuscript.md')
        self.assertEqual(len(snapshot['files']), 1)
        self.assertEqual(len(snapshot['fingerprint']), 64)

    def test_unnumbered_reference_is_flagged_not_silently_accepted(self):
        self.write('手稿文书/manuscript.md', '# T\n\n## References\n\nSmith J. Effect of X. 2020.\n')
        snapshot = cv.collect(str(self.root))
        issues = {i['issue'] for i in snapshot['issues'] if isinstance(i, dict)}
        self.assertIn('numbered_references_required', issues)
        result, _ = self.run_audit(FakeProviders())
        self.assertFalse(result['passed'])

    def test_scoped_path_rejects_escape(self):
        (self.root / '工程文件').mkdir()
        with self.assertRaises(ValueError):
            cv.scoped(str(self.root), '../outside.json')

    # ── two-database agreement ────────────────────────────────────

    def test_two_database_match_is_verified(self):
        self.write('手稿文书/manuscript.md', MANUSCRIPT)
        providers = FakeProviders(pubmed=[record()], crossref=[record()])
        result, written = self.run_audit(providers)
        self.assertTrue(result['passed'])
        self.assertEqual(result['counts']['verified'], 1)
        self.assertEqual({s['state'] for s in written['value']['results'][0]['sources']}, {'matched'})
        # The persisted report keeps raw provider records for auditability.
        self.assertIn('records', written['value']['results'][0]['sources'][0])

    def test_databases_disagree_is_conflict_not_verified(self):
        self.write('结果文件/tables/refs.ris', 'TY  - JOUR\nDO  - 10.1000/abc\nER  - \n')
        providers = FakeProviders(pubmed=[record(title='Effect of X on Y')], crossref=[record(title='A different paper entirely')])
        result, _ = self.run_audit(providers)
        self.assertFalse(result['passed'])
        self.assertEqual(result['counts']['conflict'], 1)

    def test_retraction_signal_requires_review(self):
        self.write('手稿文书/manuscript.md', MANUSCRIPT)
        providers = FakeProviders(pubmed=[record(flagged=True)], crossref=[record()])
        result, _ = self.run_audit(providers)
        self.assertFalse(result['passed'])
        self.assertEqual(result['counts']['needs_review'], 1)

    def test_one_unavailable_provider_fails_closed(self):
        self.write('手稿文书/manuscript.md', MANUSCRIPT)
        providers = FakeProviders(pubmed=cv.ProviderError('provider_unavailable'), crossref=[record()])
        result, _ = self.run_audit(providers)
        self.assertFalse(result['passed'])
        self.assertEqual(result['counts']['unavailable'], 1)

    def test_not_found_is_not_verified(self):
        self.write('手稿文书/manuscript.md', MANUSCRIPT)
        providers = FakeProviders(pubmed=[], crossref=[record()])
        result, _ = self.run_audit(providers)
        self.assertFalse(result['passed'])
        self.assertEqual(result['counts']['not_found'], 1)

    def test_reference_without_identifier_is_needs_review(self):
        self.write('手稿文书/manuscript.md', '# T\n\nSee [1].\n\n## References\n\n[1] An untraceable claim with no identifier.\n')
        providers = FakeProviders(pubmed=[record()], crossref=[record()])
        result, _ = self.run_audit(providers)
        self.assertFalse(result['passed'])
        self.assertEqual(result['counts']['needs_review'], 1)

    def test_empty_reference_section_never_passes(self):
        self.write('手稿文书/manuscript.md', '# T\n\n## References\n\n')
        result, _ = self.run_audit(FakeProviders())
        self.assertFalse(result['passed'])
        self.assertIn('empty_reference_section', {i['issue'] for i in result['coverage_issues']})

    def test_compact_view_drops_raw_provider_payloads(self):
        result = {'citation': {'id': 'x', 'raw': 'r', 'source_path': 'a.md', 'ordinal': 1},
                  'status': 'verified', 'reason': 'two_database_metadata_agreement',
                  'sources': [{'provider': 'pubmed', 'state': 'matched',
                               'records': [{'secret': 'large'}],
                               'match': {'doi': '10.1000/abc', 'url': 'https://example.invalid'}}]}
        compact = cv.view(result)
        self.assertEqual(compact['status'], 'verified')
        self.assertNotIn('records', compact['sources'][0])
        self.assertEqual(compact['sources'][0]['doi'], '10.1000/abc')


if __name__ == '__main__':
    unittest.main()
