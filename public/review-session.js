(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    const required = document.currentScript.hasAttribute('data-session-required');
    let storage;
    try { storage = root.localStorage; } catch {
      storage = {getItem(){ throw new Error('Storage unavailable'); },setItem(){},removeItem(){}};
    }
    root.ReviewSession = api.create({storage, events:root, document:root.document,
      now:()=>Date.now(), setTimeout:root.setTimeout.bind(root), clearTimeout:root.clearTimeout.bind(root),
      id:()=>root.crypto.randomUUID()});
    if (required) {
      const original = root.ReviewSession.get()?.id;
      const guard = session => { if (!session || session.id !== original) root.location.replace('/'); };
      root.ReviewSession.subscribe(guard);
      guard(root.ReviewSession.get());
    }
  }
})(typeof window === 'object' ? window : this, function() {
  'use strict';
  const KEY = 'review_session_v1', IDLE_MS = 60 * 60 * 1000;
  const cleanUid = name => String(name).toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0,50) || 'user';
  function create({storage, events, document, now, setTimeout, clearTimeout, id}) {
    let session = null, reason = '', expiryTimer = null, writeTimer = null, lastWrite = 0;
    const subscribers = new Set(), removers = [];
    const copy = () => session ? {...session} : null;
    const emit = why => { reason = why; for (const fn of subscribers) fn(copy(),why); };
    function read() {
      try { return JSON.parse(storage.getItem(KEY) || 'null'); }
      catch { return session; }
    }
    function valid(value) {
      return value && typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 100
        && typeof value.name === 'string' && value.name.trim().length > 0 && value.name.length <= 100
        && value.uid === cleanUid(value.name) && Number.isFinite(value.lastActivity)
        && value.lastActivity >= 0 && value.lastActivity <= now();
    }
    function stopTimers() {
      clearTimeout(expiryTimer); clearTimeout(writeTimer); expiryTimer = writeTimer = null;
    }
    function clear(why) {
      stopTimers(); session = null;
      try { storage.removeItem(KEY); } catch {}
      emit(why);
    }
    function schedule() {
      clearTimeout(expiryTimer);
      if (session) expiryTimer = setTimeout(()=>{ expiryTimer = null; reconcile(); }, Math.max(0,session.lastActivity + IDLE_MS - now()));
    }
    function reconcile() {
      const stored = read(), previous = session;
      if (!valid(stored)) {
        if (stored || session) clear(stored ? 'expired' : 'logout');
        return null;
      }
      session = {...stored};
      if (previous?.id === session.id) session.lastActivity = Math.max(previous.lastActivity,session.lastActivity);
      if (now() - session.lastActivity >= IDLE_MS) { clear('expired'); return null; }
      schedule();
      if (!previous || previous.id !== session.id) emit('storage');
      return copy();
    }
    function flush() {
      clearTimeout(writeTimer); writeTimer = null;
      if (!reconcile()) return;
      try { storage.setItem(KEY,JSON.stringify(session)); } catch {}
      lastWrite = now();
    }
    function touch() {
      const previousId = session?.id;
      if (!reconcile() || session.id !== previousId) return;
      session.lastActivity = now(); schedule();
      if (now() - lastWrite >= 1000) flush();
      else if (!writeTimer) writeTimer = setTimeout(flush,1000 - (now() - lastWrite));
    }
    function login(name) {
      name = String(name || '').trim().slice(0,100);
      if (!name) return null;
      stopTimers();
      session = {id:id(),name,uid:cleanUid(name),lastActivity:now()};
      try { storage.setItem(KEY,JSON.stringify(session)); } catch {}
      lastWrite = now(); schedule(); emit('login');
      return copy();
    }
    function listen(target, type, fn) {
      target.addEventListener(type,fn,{capture:true,passive:true});
      removers.push(()=>target.removeEventListener(type,fn,{capture:true}));
    }
    const activity = event => { if (event.isTrusted) touch(); };
    for (const type of ['pointerdown','pointermove','keydown','input','wheel','touchstart','touchmove']) listen(events,type,activity);
    listen(events,'storage',event=>{ if (event.key === KEY || event.key === null) reconcile(); });
    listen(events,'pagehide',flush);
    listen(events,'pageshow',reconcile);
    listen(events,'focus',reconcile);
    listen(document,'visibilitychange',()=>{ if (document.visibilityState === 'hidden') flush(); else reconcile(); });
    reconcile();
    return {
      login, logout:()=>clear('logout'), get:reconcile, touch, flush,
      reason:()=>reason,
      subscribe(fn) { subscribers.add(fn); return ()=>subscribers.delete(fn); },
      destroy() { flush(); stopTimers(); for (const remove of removers) remove(); subscribers.clear(); }
    };
  }
  return {create,KEY,IDLE_MS};
});
