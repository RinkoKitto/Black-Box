import http.client
import json
import secrets
import tempfile
import threading
import unittest
from pathlib import Path
from blackbox.server import Server
from blackbox.core import Store

class MemoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = Path(self.tmp.name) / 'memory.sqlite'
        self.raw = secrets.token_hex(24)
        self.actor = secrets.token_hex(24)
        self.other = secrets.token_hex(24)
        self.identities = [
            {'token': self.raw, 'tenant':'test', 'character':'owl', 'permission':'raw'},
            {'token': self.actor, 'tenant':'test', 'character':'owl', 'permission':'actor'},
            {'token': self.other, 'tenant':'test', 'character':'fox', 'permission':'actor'},
        ]
        self.start()

    def start(self):
        self.srv = Server(('127.0.0.1', 0), self.db, self.identities)
        self.thread = threading.Thread(target=self.srv.serve_forever)
        self.thread.start()

    def tearDown(self):
        self.srv.shutdown()
        self.thread.join()
        self.srv.server_close()

    def call(self, tool, args, credential=None):
        c = http.client.HTTPConnection(*self.srv.server_address)
        c.request('POST', '/mcp', json.dumps({'jsonrpc':'2.0','id':1,'method':'tools/call','params':{'name':tool,'arguments':args}}), {'Authorization':'Bearer '+(credential or self.actor),'Content-Type':'application/json'})
        response = c.getresponse()
        code = response.status
        body = response.read()
        c.close()
        return code, json.loads(body) if body else None

    def test_persistence_scope_and_restore(self):
        args = {'source':'test','_actor':{'characterId':'owl'},'messages':[
            {'role':'user','content':'纸灯 蓝', 'timestamp':1797000000000},
            {'role':'assistant','content':'风筝', 'timestamp':1797000000100}]}
        for _ in range(2):
            code, result = self.call('ingest_raw', args, self.raw)
            self.assertEqual(code, 200)
            self.assertEqual(result['result']['isError'], False)
        self.assertEqual(self.srv.store.db.execute('select count(*) from messages').fetchone()[0], 2)
        self.assertIn('error', self.call('ingest_raw', args)[1])
        self.assertIn('error', self.call('record_memory', {'text':'oops'}, self.raw)[1])
        ident = json.loads(self.call('record_memory', {'text':'纸灯是蓝色'})[1]['result']['content'][0]['text'])['id']
        self.assertIn('纸灯', self.call('search_memory', {'query':'纸灯'})[1]['result']['content'][0]['text'])
        self.assertEqual(self.call('read_memory', {'id':ident})[1]['result']['content'][0]['text'], '纸灯是蓝色')
        self.assertIn('error', self.call('read_memory', {'id':ident}, self.other)[1])
        self.assertIn('error', self.call('search_memory', {'query':'纸灯', '_actor':{'characterId':'fox'}})[1])
        self.srv.store.backup(Path(self.tmp.name)/'backup.sqlite')
        self.srv.shutdown()
        self.thread.join()
        self.srv.server_close()
        self.start()
        self.assertEqual(self.call('read_memory', {'id':ident})[1]['result']['content'][0]['text'], '纸灯是蓝色')
        restored = Store(Path(self.tmp.name)/'backup.sqlite')
        self.assertEqual(restored.read('test','owl',ident)[0], '纸灯是蓝色')
        restored.close()
