"use strict";

// Same private-device option as the installed apps. IndexedDB can hold a
// non-exportable CryptoKey. The origin can use it, so shared devices should
// leave this option off. No passwords, room keys or codes are written here.
const BrowserLogin = (() => {
  function record(mode,operation) {
    return new Promise((resolve,reject) => {
      const request = indexedDB.open("love-in-a-pop.login",1);
      request.onupgradeneeded = () => request.result.createObjectStore("device");
      request.onerror = request.onblocked = () => reject(Error("Device storage unavailable"));
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction("device",mode);
          const result = operation(tx.objectStore("device"));
          tx.oncomplete = () => resolve(result.result);
          tx.onabort = () => reject(tx.error);
        } catch (err) { reject(err); }
        finally { db.close(); }
      };
    });
  }
  return {
    async save({id,nickname,login,bookmarkKey}) {
      const key = await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new TextEncoder().encode(JSON.stringify({id,nickname,login,bookmarkKey}));
      const box = await crypto.subtle.encrypt({name:"AES-GCM",iv},key,data);
      await record("readwrite",store=>store.put({key,iv,box},"profile"));
    },
    async read() {
      const value = await record("readonly",store=>store.get("profile"));
      if (!value) return null;
      const bytes = await crypto.subtle.decrypt({name:"AES-GCM",iv:value.iv},value.key,value.box);
      return JSON.parse(new TextDecoder().decode(bytes));
    },
    clear:() => record("readwrite",store=>store.clear())
  };
})();
