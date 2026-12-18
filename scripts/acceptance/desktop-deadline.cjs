// Keep application work and evidence I/O on separate clocks. Only paint
// cases can request a trace drain, once, after their last measured frame.
const activeMs = 95000;
const drainMs = 120000;
const processLimit = paint => activeMs + (paint ? drainMs : 0) + 5000;

function desktopDeadline(expire) {
  const began = performance.now();
  let phase = 'actions';
  const stop = () => {
    const reason = phase;
    phase = 'expired';
    expire(reason);
  };
  let timer = setTimeout(stop, activeMs);
  return function beginDrain() {
    if (phase !== 'actions' || performance.now() - began >= activeMs) throw Error('Invalid trace drain boundary');
    clearTimeout(timer);
    phase = 'trace';
    timer = setTimeout(stop, drainMs);
  };
}

module.exports = { desktopDeadline, processLimit };
