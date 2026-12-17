from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cutover_guard import verify


class CutoverGuardTest(unittest.TestCase):
    def test_ref_and_pause_gates(self):
        plan = {"sourceRevisions":{"one":"a"*40},"preservationDigest":"b"*64}
        evidence = {"observedSourceRevisions":{"one":"c"*40},"writersDrained":True,
                    "verifiedPreservationDigest":"b"*64}
        self.assertIn("source revisions differ from the reviewed plan", verify(plan,evidence,"publish"))
        evidence["observedSourceRevisions"] = plan["sourceRevisions"]
        evidence["writersDrained"] = "true"
        self.assertIn("writer pause and drain are not verified", verify(plan,evidence,"publish"))

    def test_publish_is_not_live_or_resumed(self):
        plan = {"sourceRevisions":{"one":"a"*40},"candidateRevisions":{"one":"c"*40},
                "preservationDigest":"b"*64}
        proofs = {key:"d"*64 for key in ("readerWriterTests","candidateCatalogIntegrity","archiveByteChecks","rollbackRehearsal")}
        evidence = {"observedSourceRevisions":plan["sourceRevisions"], "verifiedPreservationDigest":"b"*64,
                    "writersDrained":True,"proofs":proofs}
        self.assertFalse(verify(plan,evidence,"publish"))
        self.assertTrue(verify(plan,evidence,"resume"))
        evidence["verifiedLiveRevisions"] = plan["candidateRevisions"]
        for k in ("deployedReaderChecks","deployedWriterChecks","liveIndexIntegrity"):
            proofs[k] = "e"*64
        self.assertFalse(verify(plan,evidence,"resume"))
        self.assertTrue(verify(plan,evidence,"post-publication"))
        proofs["resumedWriterChecks"] = "f"*64
        self.assertFalse(verify(plan,evidence,"post-publication"))
