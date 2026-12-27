"""Synthetic only. Run with PYTHONPATH=src from blackbox/."""
from contextlib import closing
from pathlib import Path
from statistics import quantiles
from tempfile import TemporaryDirectory
from time import perf_counter
from blackbox.core import Store, _pack_vector
from blackbox.embed import hybrid_search
from blackbox.recent import Recent


class Local:
    model, timeout_ms = "test", 500
    def embed_one(self, *args, **kwargs):
        return [0.25] * 768


with TemporaryDirectory() as tmp, closing(Store(Path(tmp)/"bench.db")) as store:
    blob, dim, norm = _pack_vector(Local().embed_one())
    with store.db:
        store.db.executemany("INSERT INTO memories(tenant,character,text,created_ms) VALUES('t','c',?,0)",
                             ((f"fixture {i}",) for i in range(10000)))
        store.db.executemany("INSERT INTO embeddings VALUES('memory',?,'t','c','test',?,?,?,0)",
                             ((i+1,dim,blob,norm) for i in range(10000)))
    recent = Recent(store,"t","c")
    for offset in range(0,88000,500):
        store.ingest("t","c",dict(messages=[dict(role="user",content="fixture",timestamp=1700000000000+i)
                                            for i in range(offset,offset+500)]))
    start = perf_counter()
    recent.context("unmatched",1)
    print("88k first recent (s):",round(perf_counter()-start,3))
    samples = []
    for _ in range(20):
        start = perf_counter()
        hybrid_search(store,"t","c","fixture",embedder=Local())
        samples.append(perf_counter()-start)
    print("10k x 768, local query p95 (s):",round(quantiles(samples,n=20)[-1],3))
