import io
import json
import unittest
from email.message import Message
from tempfile import TemporaryDirectory
from unittest.mock import patch

import bench.scoring as scoring


class RawBaselineTests(unittest.TestCase):
    def test_baseline_fetch_is_cached_with_user_agent(self):
        with TemporaryDirectory() as directory:
            cache = scoring.Path(directory) / "raw.json"
            headers = Message()
            headers["Content-Type"] = "text/html; charset=utf-8"
            response = io.BytesIO(b"<html>example page</html>")
            response.headers = headers
            with patch.object(scoring, "_CACHE_PATH", cache), \
                    patch.object(scoring.urllib.request, "urlopen", return_value=response) as urlopen:
                first = scoring.fetch_raw_html_baseline("https://example.test")
                second = scoring.fetch_raw_html_baseline("https://example.test")
            self.assertEqual(first, second)
            self.assertEqual(urlopen.call_count, 1)
            self.assertEqual(urlopen.call_args.args[0].get_header("User-agent"),
                             "Mozilla/5.0 (compatible; CrawlBench/0.1)")
            self.assertEqual(json.loads(cache.read_text())["https://example.test"], list(first))


if __name__ == "__main__":
    unittest.main()
