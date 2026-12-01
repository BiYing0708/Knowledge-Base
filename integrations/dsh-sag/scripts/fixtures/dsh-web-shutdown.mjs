// Windows child.kill('SIGTERM') forcibly terminates Node. The private IPC
// channel lets the actual DSH process run its registered shutdown handler.
function shutdown() {
  process.off('message', handleMessage)
  process.off('disconnect', shutdown)
  if (!process.emit('SIGTERM', 'SIGTERM')) throw new Error('DSH has no SIGTERM shutdown handler')
}

function handleMessage(message) {
  if (message === 'shutdown') shutdown()
}

process.on('message', handleMessage)
process.once('disconnect', shutdown)
process.channel.unref()
