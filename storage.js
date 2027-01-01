"use strict";

// The storage list never fetches or opens media, including unopened one-time posts.
function createStoragePanel({current,request,onRemoved,onEnded}) {
  const $ = selector => document.querySelector(selector);
  const dialog = $("#storage-dialog");
  const confirm = $("#confirm-removal");
  const list = $("#space-files");
  const status = $("#space-status");
  const retry = $("#space-retry");
  const toggle = $("#toggle-files");
  const review = $("#review-remove");
  const remove = $("#remove-files");
  const cancel = $("#keep-files");
  const meter = $("#space-meter");
  const names = {video:"Video",image:"Photo",voice:"Voice note",file:"File"};
  const date = new Intl.DateTimeFormat([], {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
  let session, pending;

  function size(bytes) {
    if (!bytes) return "0 MB";
    if (bytes < 1_000_000) return Math.ceil(bytes / 1000) + " KB";
    return Number((bytes / 1_000_000).toFixed(1)) + " MB";
  }

  function space(left) {
    meter.value = meter.max - left;
    $("#space-free").textContent = size(left) + " free for media";
  }

  function updateSelection() {
    const checked = [...list.querySelectorAll(":checked")];
    const bytes = checked.reduce((total,el) => total + Number(el.dataset.bytes),0);
    const empty = !list.childElementCount;
    $("#space-actions").hidden = review.hidden = empty;
    toggle.textContent = checked.length === list.childElementCount ? "Clear selection" : "Select all";
    review.disabled = !checked.length;
    review.textContent = checked.length ? "Remove selected · " + size(bytes) : "Remove selected";
    return {ids:checked.map(el => Number(el.value)),bytes};
  }

  function render(files,message = "") {
    const rows = files.map(file => {
      const row = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.value = file.id;
      check.dataset.bytes = file.bytes;
      const title = document.createElement("span");
      const who = file.author === null ? "View once" : file.author === session.room.side ? "You" : session.room.peerName;
      title.textContent = names[file.kind] + " · " + who;
      const when = document.createElement("small");
      when.textContent = date.format(file.at);
      title.append(when);
      const amount = document.createElement("b");
      amount.textContent = size(file.bytes);
      row.append(check,title,amount);
      return row;
    });
    list.replaceChildren(...rows);
    list.scrollTop = 0;
    status.textContent = message || (rows.length ? "" : "No photos, videos, voice notes or files to remove.");
    updateSelection();
  }

  async function load() {
    const task = session = {room:current()};
    $("#space-overview").hidden = retry.hidden = true;
    render([],"Checking storage…");
    try {
      const data = await request("storage",{},task.room);
      if (session !== task || !dialog.open) return;
      meter.max = data.mediaCapacity;
      space(data.mediaLeft);
      $("#space-overview").hidden = false;
      render(data.files);
    } catch (err) {
      if (session !== task) return;
      if (err.status === 410) return onEnded();
      status.textContent = err.message;
      retry.hidden = false;
    }
  }

  $("#storage").onclick = () => {
    dialog.showModal();
    load();
  };
  retry.onclick = load;
  dialog.querySelector(".close").onclick = () => dialog.close();
  dialog.onclose = () => {
    session = pending = null;
    list.replaceChildren();
    status.textContent = "";
    $("#remove-summary").textContent = "";
  };

  list.onchange = updateSelection;
  toggle.onclick = () => {
    const all = !!list.querySelector("input:not(:checked)");
    for (const input of list.querySelectorAll("input")) input.checked = all;
    updateSelection();
  };
  review.onclick = () => {
    pending = updateSelection();
    const count = pending.ids.length;
    if (!count) return;
    const files = count === 1 ? "1 file" : count + " files";
    $("#remove-summary").textContent = "This will permanently remove " + files + " (" +
      size(pending.bytes) + ") from your shared chat. You can’t undo this.";
    $("#remove-status").textContent = "";
    confirm.showModal();
  };
  cancel.onclick = () => confirm.close();
  confirm.oncancel = event => { if (remove.disabled) event.preventDefault(); };
  remove.onclick = async () => {
    const task = session;
    if (!task || !pending || remove.disabled) return;
    const ids = pending.ids;
    remove.disabled = cancel.disabled = true;
    $("#remove-status").textContent = "Removing…";
    try {
      const data = await request("remove-media",{ids},task.room);
      if (session !== task) return;
      confirm.close();
      pending = null;
      // All selected IDs are gone, including ones already removed by the other side.
      onRemoved(task.room,ids,data.mediaLeft);
      space(data.mediaLeft);
      render(data.files,data.freed ? "Freed " + size(data.freed) + " for this chat." : "Those files are already gone.");
      dialog.querySelector(".close").focus();
    } catch (err) {
      if (session !== task) return;
      if (err.status === 410) return onEnded();
      $("#remove-status").textContent = err.message;
    } finally {
      remove.disabled = cancel.disabled = false;
    }
  };

  return {
    sync(left,gone) {
      if (!session || !dialog.open || $("#space-overview").hidden) return;
      space(left);
      if (!gone.length) return;
      const removed = new Set(gone);
      for (const input of list.querySelectorAll("input")) {
        if (removed.has(Number(input.value))) input.parentElement.remove();
      }
      updateSelection();
      if (!list.childElementCount && !status.textContent) status.textContent = "No files left to remove.";
    },
    close() {
      session = pending = null;
      if (confirm.open) confirm.close();
      if (dialog.open) dialog.close();
    }
  };
}
