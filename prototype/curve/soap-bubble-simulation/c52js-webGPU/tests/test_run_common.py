"""Stdlib tests for the local server and its evidence receiver."""

from __future__ import annotations

import base64
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.request import Request, urlopen
from http.server import ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import _run_common as run_common  # noqa: E402


class RunnerHelpersTest(unittest.TestCase):
    def test_safe_name_rejects_paths_and_special_characters(self):
        self.assertEqual(run_common.safe_name("../../scene test"), "scene-test")
        self.assertEqual(run_common.safe_name("../"), "browser-test")

    def test_page_url_forwards_query_without_duplicate_question_mark(self):
        self.assertEqual(run_common.page_url("checks/smoke.html", "?run=render&n=4"), "/checks/smoke.html?run=render&n=4")
        self.assertEqual(run_common.page_url("index.html", ""), "/index.html")

    def test_save_evidence_writes_log_and_sanitized_frame(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            logs = base / "experiments" / "logs"
            data_url = "data:image/png;base64," + base64.b64encode(b"png-payload").decode("ascii")
            result = run_common.save_evidence({
                "name": "../../visual test",
                "text": "machine · chrome 123\n[result] PASS",
                "frames": [{"label": "../hero frame", "dataUrl": data_url}],
            }, logs, base)
            log_path = base / result["file"]
            frame_dir = base / result["framesDir"]
            self.assertRegex(log_path.name, r"^visual-test-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.log$")
            self.assertTrue(log_path.is_file())
            self.assertTrue(log_path.read_text(encoding="utf-8").endswith("[result] PASS\n"))
            self.assertEqual(result["frameCount"], 1)
            frame_path = next(frame_dir.iterdir())
            self.assertEqual(frame_path.name, "01-hero-frame.png")
            self.assertEqual(frame_path.read_bytes(), b"png-payload")

    def test_invalid_frame_does_not_leave_partial_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            logs = Path(tmp) / "logs"
            with self.assertRaises(ValueError):
                run_common.save_evidence({
                    "name": "bad",
                    "text": "some report",
                    "frames": [{"label": "bad", "dataUrl": "data:image/png;base64,not!base64"}],
                }, logs)
            self.assertFalse(logs.exists())


class RunnerHttpTest(unittest.TestCase):
    def test_server_sets_isolation_headers_and_saves_send_log_post(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            (base / "webgpu-smoke.html").write_text("<!doctype html><title>test</title>", encoding="utf-8")
            logs = base / "experiments" / "logs"
            server = ThreadingHTTPServer(("127.0.0.1", 0), run_common.make_handler(base, logs))
            server.daemon_threads = True
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            root_url = "http://127.0.0.1:{}".format(server.server_address[1])
            try:
                with urlopen(root_url + "/webgpu-smoke.html", timeout=3) as response:
                    body = response.read().decode("utf-8")
                    self.assertIn("<title>test</title>", body)
                    self.assertEqual(response.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
                    self.assertEqual(response.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
                    self.assertEqual(response.headers.get("Cache-Control"), "no-store")

                payload = json.dumps({"name": "webgpu-smoke", "text": "[result] PASS", "frames": []}).encode("utf-8")
                request = Request(root_url + "/__evidence", data=payload, headers={"Content-Type": "application/json"}, method="POST")
                with urlopen(request, timeout=3) as response:
                    result = json.loads(response.read().decode("utf-8"))
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
                self.assertTrue(result["ok"])
                self.assertEqual(result["frameCount"], 0)
                self.assertTrue((base / result["file"]).is_file())
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=3)


if __name__ == "__main__":
    unittest.main()
