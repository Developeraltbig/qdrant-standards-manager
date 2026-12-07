let io;
export function setIO(serverIO) { io = serverIO; }
export function emitEvent(event, data) { if (io) io.emit(event, data); }
