"""Optional psutil regression test: sample temporary inference allocations."""
from pathlib import Path
import sys
import threading
import unittest
try:
    import psutil
except ImportError:
    psutil=None
ROOT=Path(__file__).resolve().parent.parent
for path in (ROOT,ROOT/'service',ROOT/'training',ROOT/'inference'):
    sys.path.insert(0,str(path))


@unittest.skipIf(psutil is None,'Install psutil to sample inference memory')
class Memory(unittest.TestCase):
    def test_prediction_peak_stays_below_free_instance_limit(self):
        from onnx_understander import OnnxUnderstander
        bot=OnnxUnderstander(ROOT/'artifacts/ecobite-intent-v0.4-onnx')
        process=psutil.Process()
        peak=[process.memory_info().rss]
        stop=threading.Event()
        def sample():
            while not stop.wait(.001):
                peak[0]=max(peak[0],process.memory_info().rss)
        thread=threading.Thread(target=sample,daemon=True)
        thread.start()
        try:
            for text in ('Tôi muốn ăn cơm dưới 50k','Tôi bị dị ứng đậu phộng','Tôi muốn ăn chay'):
                bot.predict(text)
        finally:
            stop.set()
            thread.join()
        self.assertLess(peak[0],460*1024**2,f'Inference peak: {peak[0]/1024**2:.1f} MiB')


if __name__=='__main__':
    unittest.main()
