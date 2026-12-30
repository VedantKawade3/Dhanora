"""Bounded, process-local storage for immutable document artifacts only."""

from collections import OrderedDict
from concurrent.futures import Future
from threading import Lock
from time import monotonic


class ReadCache:
    def __init__(self, *, limit, entries, ttl, clock=monotonic):
        self.limit, self.entries, self.ttl = limit, entries, ttl
        self.clock = clock
        self.lock = Lock()
        self.pending = {}
        self.data = OrderedDict()
        self.size = 0

    def get(self, key, produce):
        """Share one computation per key. No thread holds the lock during OCR."""
        with self.lock:
            now = self.clock()
            for k, (expiry, value) in list(self.data.items()):
                if expiry <= now:
                    self.size -= len(value)
                    del self.data[k]
            if key in self.data:
                self.data.move_to_end(key)
                return self.data[key][1]
            future = self.pending.get(key)
            leader = future is None
            if leader:
                self.pending[key] = future = Future()
        if not leader:
            return future.result()
        try:
            result = produce()
            if self.ttl and len(result) <= self.limit:
                with self.lock:
                    self.data[key] = (self.clock() + self.ttl, result)
                    self.size += len(result)
                    while len(self.data) > self.entries or self.size > self.limit:
                        _, (_, evicted) = self.data.popitem(last=False)
                        self.size -= len(evicted)
            future.set_result(result)
            return result
        except BaseException as error:
            future.set_exception(error)
            raise
        finally:
            with self.lock:
                del self.pending[key]
