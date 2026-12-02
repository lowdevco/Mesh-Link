import React, { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  CircleCheck,
  Download,
  Folder,
  CloudUpload,
  Copy,
  FolderPlus,
  Link2,
  Plus,
  QrCode,
  Radio,
  RotateCw,
  Send,
  Trash2,
  TriangleAlert,
  Unplug,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import ConnectionStatus from "@/components/ConnectionStatus";
import DeviceLink from "@/components/DeviceLink";
import TransferProgress from "@/components/TransferProgress";
import FileIcon from "@/components/FileIcon";
import RoomCode from "@/components/RoomCode";
import LargeFileDialog from "@/components/LargeFileDialog";
import { getDeviceInfo, formatBytes, makeRoomCode } from "@/utils/deviceInfo";
import QRCode from "qrcode";
import { MeshLinkConnection, makeLinkSecret } from "@/utils/webrtc";
import { useWakeLock } from "@/hooks/useWakeLock";
import { requestNotificationPermission } from "@/utils/notifications";
import { cn } from "@/lib/utils";
import { SameNetworkNote } from "@/components/NetworkTips";

// phase: "idle" → "creating" → "waiting" ⇄ "connected"; any → "error"
// Expand a dropped file/folder entry into Files, keeping the folder path (sent as relativePath).
async function filesFromEntry(entry) {
  if (entry.isFile) {
    const file = await new Promise((res, rej) => entry.file(res, rej));
    const path = entry.fullPath.replace(/^\//, "");
    if (path.includes("/")) Object.defineProperty(file, "webkitRelativePath", { value: path });
    return [file];
  }
  const reader = entry.createReader();
  const out = [];
  // readEntries returns results in batches (~100); keep reading until it returns none.
  for (let batch; (batch = await new Promise((res, rej) => reader.readEntries(res, rej))).length; )
    for (const child of batch) out.push(...(await filesFromEntry(child)));
  return out;
}

export default function SendPage() {
  const [localDevice] = useState(() => getDeviceInfo());
  const [phase, setPhase] = useState("idle");
  const [error, setError] = useState("");
  const [status, setStatus] = useState({ text: "No room", type: "idle" });
  const [room, setRoom] = useState("");
  const [secret, setSecret] = useState("");
  const [qr, setQr] = useState({ state: "idle", src: "" }); // idle | loading | ready | error

  const [queue, setQueue] = useState([]);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(null);
  const [sentLog, setSentLog] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  // Files the receiving device sends back.
  const [received, setReceived] = useState([]);
  const [incoming, setIncoming] = useState(null);
  const [largeFile, setLargeFile] = useState(null);
  const receivedRef = useRef(received);
  receivedRef.current = received;
  useEffect(() => () => receivedRef.current.forEach((f) => f.url && URL.revokeObjectURL(f.url)), []);

  const connRef = useRef(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);

  useEffect(() => () => connRef.current?.close(), []);
  useWakeLock(phase === "connected");

  const createRoom = async () => {
    connRef.current?.close();
    requestNotificationPermission();

    const code = makeRoomCode();
    const linkSecret = makeLinkSecret();
    setRoom(code);
    setSecret(linkSecret);
    setPhase("creating");
    setError("");
    setQueue([]);
    setSending(false);
    setProgress(null);
    setQr({ state: "loading", src: "" });

    // Drawn on-device: the link secret in the #fragment must never reach a server.
    QRCode.toDataURL(`${window.location.origin}/receive?room=${encodeURIComponent(code)}#k=${linkSecret}`, { margin: 1 })
      .then((src) => setQr({ state: "ready", src }))
      .catch(() => setQr({ state: "error", src: "" }));

    const connection = new MeshLinkConnection({
      role: "send",
      room: code,
      secret: linkSecret,
      onStatusChange: (text, type) => {
        setStatus({ text, type });
        if (type === "bad") {
          setError(text);
          setPhase((p) => (p === "connected" ? p : "error"));
        }
      },
      onPeerConnected: () => {
        setPhase("connected");
        toast.success("Receiver connected");
      },
      onPeerDisconnected: () => {
        if (phaseRef.current === "connected") toast.warning("Receiver disconnected");
        setIncoming(null);
        setLargeFile(null);
        setPhase((p) => (p === "error" ? p : "waiting"));
      },
      onSendProgress: setProgress,
      onTransferCancelled: () => {
        setSending(false);
        setIncoming(null);
        setLargeFile(null);
      },
      onReceiveProgress: (p) => setIncoming(p.percent >= 100 ? null : p),
      onLargeFileDetected: setLargeFile,
      onFileReceived: (item) => {
        setReceived((r) => [item, ...r]);
        setIncoming(null);
        setLargeFile(null);
        toast.success("File received", { description: item.name });
      },
    });
    connRef.current = connection;

    try {
      await connection.connect();
      setPhase((p) => (p === "creating" ? "waiting" : p));
    } catch (e) {
      setError(e.message);
      setPhase("error");
    }
  };

  const closeRoom = () => {
    connRef.current?.close();
    connRef.current = null;
    setPhase("idle");
    setRoom("");
    setQueue([]);
    setProgress(null);
    setStatus({ text: "No room", type: "idle" });
  };

  const copy = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Couldn't copy — select and copy it manually.");
    }
  };
  const joinUrl = room ? `${window.location.origin}/receive?room=${encodeURIComponent(room)}#k=${secret}` : "";

  // Files inside a folder are grouped into one queue item, sent as <folder>.zip so the structure survives
  // (browsers save each received file on its own and would flatten it).
  const addFiles = (files) => {
    const loose = [];
    const folders = new Map();
    for (const f of Array.from(files || [])) {
      const path = f.webkitRelativePath || "";
      if (!path.includes("/")) loose.push(f);
      else {
        const top = path.split("/")[0];
        if (!folders.has(top)) folders.set(top, []);
        folders.get(top).push(f);
      }
    }
    const grouped = [...folders].map(([name, list]) => ({
      folder: true,
      name,
      files: list,
      size: list.reduce((a, f) => a + f.size, 0),
    }));
    if (loose.length || grouped.length) setQueue((q) => [...q, ...loose, ...grouped]);
  };

  // shortcut: folders are zipped in memory before sending, so very large folders (GBs) can exhaust RAM; stream the zip if that matters.
  const toSendable = async (item) => {
    if (!item.folder) return item;
    const zipName = `${item.name}.zip`;
    setProgress({ zipping: true, currentFile: zipName, percent: 0, speedText: `Packing ${item.files.length} files…`, etaText: "" });
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    for (const f of item.files) zip.file(f.webkitRelativePath, f);
    let last = -1;
    // STORE (no compression): fast, and most big files are already compressed.
    const blob = await zip.generateAsync({ type: "blob" }, ({ percent, currentFile }) => {
      const pct = Math.floor(percent);
      if (pct === last) return; // onUpdate fires per chunk; re-render only when the number changes
      last = pct;
      setProgress({ zipping: true, currentFile: zipName, percent: pct, speedText: currentFile ? `Packing ${currentFile}` : "Finishing…", etaText: "" });
    });
    return new File([blob], `${item.name}.zip`, { type: "application/zip" });
  };

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("shared") || !("caches" in window)) return;
    window.history.replaceState(null, "", "/send");
    (async () => {
      const cache = await caches.open("meshlink-share");
      const files = [];
      for (const req of await cache.keys()) {
        const res = await cache.match(req);
        const blob = await res.blob();
        files.push(new File([blob], decodeURIComponent(res.headers.get("x-name") || "file"), { type: blob.type }));
      }
      await caches.delete("meshlink-share"); // don't leave shared files lying around on the device
      if (!files.length) return;
      createRoom();
      addFiles(files);
    })().catch(() => toast.error("Couldn't read the shared files."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancelIncoming = () => {
    connRef.current?.cancelTransfer();
    setIncoming(null);
    setLargeFile(null);
  };

  const totalBytes = queue.reduce((acc, f) => acc + f.size, 0);

  const sendAll = async () => {
    if (!connRef.current || queue.length === 0) return;
    const batch = queue;
    setSending(true);
    setProgress({ currentFile: batch[0].name, percent: 0, currentBytes: 0, totalBytes, speedText: "", etaText: "" });
    try {
      const sendable = [];
      for (const item of batch) sendable.push(await toSendable(item)); // one at a time to limit memory
      // Leave the zipping state; large files then wait for the receiver to accept before bytes flow.
      setProgress({ currentFile: sendable[0].name, percent: 0, speedText: "Waiting for the receiver…", etaText: "" });
      await connRef.current.sendFiles(sendable);
      setSentLog((log) => [
        ...batch.map((f) => ({ name: f.folder ? `${f.name}/` : f.webkitRelativePath || f.name, size: f.size })),
        ...log,
      ]);
      setQueue([]);
      setStatus({ text: "All files sent", type: "good" });
      toast.success(`Sent ${batch.length} ${batch.length === 1 ? "item" : "items"}`, {
        description: formatBytes(batch.reduce((a, f) => a + f.size, 0)),
      });
    } catch (err) {
      if (/cancel/i.test(err.message)) toast.info("Transfer cancelled");
      else toast.error("Send failed", { description: err.message });
    } finally {
      setSending(false);
      setProgress(null);
    }
  };

  const connected = phase === "connected";

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Send files</h1>
          <p className="mt-1 text-sm text-muted-foreground">Create a room, connect the receiver, then drop in your files.</p>
        </div>
        <ConnectionStatus text={status.text} type={status.type} />
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[340px_1fr]">
        {/* Pairing */}
        <Card>
          <CardHeader>
            <CardTitle>Pairing</CardTitle>
            <CardDescription>Share this with the receiving device.</CardDescription>
            {(phase === "waiting" || connected) && (
              <CardAction>
                <Button variant="ghost" size="sm" onClick={closeRoom}>
                  <Unplug /> Close
                </Button>
              </CardAction>
            )}
          </CardHeader>

          <CardContent>
            {phase === "idle" && (
              <Empty className="border border-dashed py-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Radio />
                  </EmptyMedia>
                  <EmptyTitle>No room yet</EmptyTitle>
                  <EmptyDescription>A room gives you a one-time code and QR for the receiver.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={createRoom}>
                    <Plus /> Create room
                  </Button>
                </EmptyContent>
              </Empty>
            )}

            {phase === "creating" && (
              <div className="space-y-5" aria-busy="true" aria-label="Creating room">
                <div className="flex justify-center gap-1.5">
                  {Array.from({ length: 6 }, (_, i) => (
                    <Skeleton key={i} className="h-12 w-10 rounded-lg" />
                  ))}
                </div>
                <Skeleton className="mx-auto aspect-square w-44 rounded-xl" />
                <div className="grid grid-cols-2 gap-2">
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                </div>
              </div>
            )}

            {phase === "error" && (
              <Alert variant="destructive">
                <TriangleAlert />
                <AlertTitle>Couldn't open the room</AlertTitle>
                <AlertDescription>
                  <p>{error || "Something went wrong."}</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={createRoom}>
                    <RotateCw /> Try again
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            {(phase === "waiting" || connected) && (
              <div className="space-y-5">
                <RoomCode code={room} />

                <div className="mx-auto grid aspect-square w-44 place-items-center overflow-hidden rounded-xl bg-white p-2">
                  {qr.state === "loading" && <Skeleton className="size-full rounded-lg bg-neutral-200" />}
                  {qr.state === "ready" && <img src={qr.src} alt={`QR code to join room ${room}`} className="size-full" />}
                  {qr.state === "error" && (
                    <div className="flex flex-col items-center gap-2 p-4 text-center text-xs text-neutral-500">
                      <QrCode className="size-6" />
                      QR unavailable. Share the code or link instead.
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => copy(room, "Room code")}>
                    <Copy /> Code
                  </Button>
                  <Button variant="outline" onClick={() => copy(joinUrl, "Join link")}>
                    <Link2 /> Link
                  </Button>
                </div>
              </div>
            )}
            <SameNetworkNote className="mt-5" />
          </CardContent>
        </Card>

        {/* Files */}
        <Card>
          <CardHeader>
            <CardTitle>Files</CardTitle>
            <CardDescription>
              {connected ? "Add files or a folder, then send." : "Available once a receiver connects."}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            <DeviceLink
              local={localDevice}
              peerLabel="Receiver"
              peerName="Receiving device"
              state={connected ? "connected" : phase === "waiting" ? "waiting" : "idle"}
            />

            {!connected && (
              <Empty className="border border-dashed py-12">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    {phase === "waiting" ? <Spinner /> : <CloudUpload />}
                  </EmptyMedia>
                  <EmptyTitle>{phase === "waiting" ? "Waiting for the receiver" : "Not connected"}</EmptyTitle>
                  <EmptyDescription>
                    {phase === "waiting"
                      ? `On the other device, open Receive and enter ${room}, or scan the QR.`
                      : "Create a room on the left to get started."}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}

            {connected && (
              <>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    if (sending) return;
                    // Entries must be read synchronously inside the drop event; folders are expanded after.
                    const entries = [...e.dataTransfer.items].filter((it) => it.kind === "file").map((it) => it.webkitGetAsEntry?.());
                    if (entries.length && entries.every(Boolean))
                      Promise.all(entries.map(filesFromEntry))
                        .then((lists) => addFiles(lists.flat()))
                        .catch(() => toast.error("Couldn't read that folder"));
                    else addFiles(e.dataTransfer.files);
                  }}
                  className={cn(
                    "flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-10 text-center transition-colors outline-none",
                    "hover:border-brand/50 hover:bg-brand/5 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
                    dragOver && "border-brand bg-brand/10"
                  )}
                >
                  <span className="grid size-11 place-items-center rounded-full bg-brand/10 text-brand">
                    <CloudUpload className="size-5" />
                  </span>
                  <span className="text-sm font-medium">{dragOver ? "Drop to add" : "Drop files or folders here, or click to browse"}</span>
                  <span className="text-xs text-muted-foreground">Any type, any size</span>
                </button>
                <input ref={fileInputRef} type="file" multiple hidden onChange={(e) => (addFiles(e.target.files), (e.target.value = ""))} />
                <input
                  ref={folderInputRef}
                  type="file"
                  webkitdirectory=""
                  multiple
                  hidden
                  onChange={(e) => (addFiles(e.target.files), (e.target.value = ""))}
                />

                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">
                    Queue <span className="text-muted-foreground">({queue.length})</span>
                  </p>
                  {/* Browsers can't pick files and folders in one dialog, so folders get their own picker. */}
                  <Button variant="ghost" size="sm" disabled={sending} onClick={() => folderInputRef.current?.click()}>
                    <FolderPlus /> Or choose a folder
                  </Button>
                </div>

                {queue.length === 0 ? (
                  <p className="rounded-xl border border-border bg-muted/20 px-4 py-6 text-center text-sm text-muted-foreground">
                    Nothing queued yet.
                  </p>
                ) : (
                  <div className="max-h-72 rounded-xl border border-border overflow-y-auto">
                    <ul className="divide-y divide-border">
                      {queue.map((f, i) => {
                        const label = f.folder ? `${f.name}/` : f.webkitRelativePath || f.name;
                        return (
                          <li key={`${label}-${f.size}-${i}`} className="flex items-center gap-3 px-3 py-2.5">
                            {f.folder ? (
                              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-violet-400/10 text-violet-400">
                                <Folder className="size-4" />
                              </span>
                            ) : (
                              <FileIcon name={f.name} />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm" title={label}>
                                {label}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {f.folder ? `${f.files.length} files · ${formatBytes(f.size)} · sent as ${f.name}.zip` : formatBytes(f.size)}
                              </p>
                            </div>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={sending}
                              onClick={() => setQueue((q) => q.filter((_, j) => j !== i))}
                              aria-label={`Remove ${label}`}
                            >
                              <Trash2 />
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {incoming && (
                  <TransferProgress
                    title="Receiving"
                    fileName={incoming.fileName}
                    percent={incoming.percent}
                    currentBytes={incoming.currentBytes}
                    totalBytes={incoming.totalBytes}
                    speedText={incoming.speedText}
                    etaText={incoming.etaText}
                    disk={incoming.mode === "disk"}
                    onCancel={cancelIncoming}
                  />
                )}

                {sending && progress && (
                  <TransferProgress
                    title={progress.zipping ? "Packing folder before sending" : "Sending"}
                    zipping={progress.zipping}
                    fileName={progress.currentFile}
                    percent={progress.percent}
                    currentBytes={progress.currentBytes}
                    totalBytes={progress.totalBytes}
                    speedText={progress.speedText}
                    etaText={progress.etaText}
                    onCancel={progress.zipping ? undefined : () => connRef.current?.cancelTransfer()}
                  />
                )}
              </>
            )}
          </CardContent>

          {connected && (
            <CardFooter className="justify-between gap-3">
              <span className="text-sm text-muted-foreground">{queue.length ? formatBytes(totalBytes) : "—"}</span>
              <Button onClick={sendAll} disabled={sending || !!incoming || queue.length === 0}>
                {sending ? <Spinner /> : <Send />}
                {sending ? (progress?.zipping ? "Zipping…" : "Sending…") : `Send ${queue.length || ""}`.trim()}
              </Button>
            </CardFooter>
          )}
        </Card>
      </div>

      {received.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Received from the other device</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border rounded-xl border border-border">
              {received.map((f) => (
                <li key={f.id} className="flex items-center gap-3 px-3 py-2.5">
                  <FileIcon name={f.name} />
                  <span className="min-w-0 flex-1 truncate text-sm" title={f.relativePath}>
                    {f.relativePath}
                  </span>
                  <span className="text-xs text-muted-foreground">{formatBytes(f.size)}</span>
                  {f.savedToDisk ? (
                    <CircleCheck className="size-4 text-success" aria-label="Saved to disk" />
                  ) : (
                    <Button asChild variant="outline" size="sm">
                      <a href={f.url} download={f.name}>
                        <Download /> Save
                      </a>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <LargeFileDialog
        file={largeFile}
        onDisk={() => (setLargeFile(null), connRef.current?.acceptDirectDisk(largeFile?.id))}
        onRam={() => (setLargeFile(null), connRef.current?.acceptRamMode(largeFile?.id))}
        onCancel={cancelIncoming}
      />

      {sentLog.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Sent this session</CardTitle>
            <CardAction>
              <Button variant="ghost" size="sm" onClick={() => setSentLog([])}>
                Clear
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border rounded-xl border border-border">
              {sentLog.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-3 px-3 py-2.5">
                  <FileIcon name={f.name} />
                  <span className="min-w-0 flex-1 truncate text-sm">{f.name}</span>
                  <span className="text-xs text-muted-foreground">{formatBytes(f.size)}</span>
                  <CircleCheck className="size-4 text-success" aria-label="Sent" />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
