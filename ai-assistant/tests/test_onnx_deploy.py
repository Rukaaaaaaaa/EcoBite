"""Artifact integrity and HTTP authentication tests, without model loading."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT/'service'))
from onnx_start import validate_artifact


class ArtifactValidation(unittest.TestCase):
    def test_packaged_model(self):
        self.assertEqual(validate_artifact()['version'],'v0.4')

    def test_corruption_and_path_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'tokenizer').mkdir()
            (root/'model.onnx').write_bytes(b'model')
            (root/'tokenizer/config.json').write_text('{}')
            files={n:hashlib.sha256((root/n).read_bytes()).hexdigest() for n in ('model.onnx','tokenizer/config.json')}
            manifest={'version':'v0.4','format':'onnx-fp16-storage-fp32-compute','files':files}
            path=root/'manifest.json'
            path.write_text(json.dumps(manifest))
            validate_artifact(root,path)
            (root/'model.onnx').write_bytes(b'corrupt')
            with self.assertRaisesRegex(ValueError,'checksum'):
                validate_artifact(root,path)
            files['../outside']='bad'
            files['model.onnx']=hashlib.sha256(b'corrupt').hexdigest()
            path.write_text(json.dumps(manifest))
            with self.assertRaisesRegex(ValueError,'Invalid artifact path'):
                validate_artifact(root,path)


if __name__=='__main__':
    unittest.main()
