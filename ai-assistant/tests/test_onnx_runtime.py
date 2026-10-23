"""Real-model HTTP smoke test for the Torch-free production entry point."""
import json
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
import secrets
import sys
import threading
import unittest
ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT/'service'))
import onnx_start as D
from onnx_understander import OnnxUnderstander


class Runtime(unittest.TestCase):
    def test_authenticated_model_http(self):
        D.validate_artifact()
        bot=OnnxUnderstander(D.ARTIFACT)
        self.assertNotIn('torch',sys.modules)
        key=secrets.token_urlsafe(32)
        pipe=D.S.Pipeline(D.S.LockedUnderstander(bot,'phobert-onnx-fp16-storage'),catalog='has_results')
        info={'understander':'phobert-onnx-fp16-storage','model_version':'v0.4','model_dir':D.ARTIFACT.name}
        http=ThreadingHTTPServer(('127.0.0.1',0),D.S.make_handler(pipe,info,key,5))
        thread=threading.Thread(target=http.serve_forever,daemon=True)
        thread.start()
        def request(method,path,body=None,authenticated=False):
            client=HTTPConnection('127.0.0.1',http.server_port,timeout=10)
            headers={'Content-Type':'application/json'}
            if authenticated:
                headers['X-AI-Key']=key
            client.request(method,path,json.dumps(body) if body else None,headers)
            response=client.getresponse()
            status=response.status
            data=json.loads(response.read())
            client.close()
            return status,data
        try:
            status,health=request('GET','/health')
            self.assertEqual(status,200)
            self.assertTrue(health['auth'])
            self.assertEqual(health['model_version'],'v0.4')
            self.assertEqual(request('POST','/ai/message',{'message':'rice'})[0],401)
            status,message=request('POST','/ai/message',{'message':'Tôi muốn ăn cơm dưới 50k','context':None},True)
            self.assertEqual(status,200)
            self.assertIn('context',message)
            self.assertIn('needs_backend',message)
            self.assertNotEqual(message.get('outcome'),'ERROR')
            status,filtered=request('POST','/filter',{'constraints':{'avoid':[],'kinds':{}},'candidates':[]},True)
            self.assertEqual(status,200)
            self.assertEqual(filtered['kept'],[])
        finally:
            http.shutdown()
            http.server_close()
            thread.join()


if __name__=='__main__':
    unittest.main()
