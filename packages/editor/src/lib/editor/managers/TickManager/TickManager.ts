import { throttleToNextFrame as _throttleToNextFrame, bind } from '@tldraw/utils'
import type { Editor } from '../../Editor'

const throttleToNextFrame =
	typeof process !== 'undefined' && process.env.NODE_ENV === 'test'
		? // At test time we should use actual raf and not throttle, because throttle was set up to evaluate immediately during tests, which causes stack overflow
			// for the tick manager since it sets up a raf loop.
			function mockThrottle(cb: any) {
				// eslint-disable-next-line no-restricted-globals
				const frame = requestAnimationFrame(cb)
				return () => cancelAnimationFrame(frame)
			}
		: _throttleToNextFrame

/** @internal */
export class TickManager {
	constructor(public editor: Editor) {
		this.editor.disposables.add(this.dispose)
		this.start()
	}

	cancelRaf?: null | (() => void)
	isPaused = true
	now = 0

	// Not `private` so test harnesses (e.g. `Driver.forceTick`) can iterate
	// the registry directly to drive internal listeners without going through
	// the full tick loop.
	listeners = new Set<(elapsed: number) => void>()

	/**
	 * Register a callback to be invoked on each tick. Returns an unsubscribe
	 * function. All registered callbacks are cleared on `dispose()`, which
	 * prevents stale listeners (e.g. from a previous React strict-mode mount)
	 * from running after the manager is torn down.
	 */
	onTick(cb: (elapsed: number) => void): () => void {
		this.listeners.add(cb)
		return () => {
			this.listeners.delete(cb)
		}
	}

	start() {
		this.isPaused = false
		this.cancelRaf?.()
		this.cancelRaf = throttleToNextFrame(this.tick)
		this.now = Date.now()
	}

	@bind
	tick() {
		if (this.isPaused) {
			return
		}

		const now = Date.now()
		const elapsed = now - this.now
		this.now = now

		// updatePointerVelocity stays hard-coded for now so that pointer
		// velocity reflects the live screen position before listeners run.
		// Demoting it to a frame listener (issue #8892 suggested fix) changes
		// the order observable by tests and is deferred to a follow-up.
		this.editor.inputs.updatePointerVelocity(elapsed)

		// Invoke registered listeners before emitting public events so that
		// downstream `editor.on('tick', ...)` handlers observe the up-to-date
		// state that listeners may have written.
		for (const cb of this.listeners) {
			cb(elapsed)
		}

		this.editor.emit('frame', elapsed)
		this.editor.emit('tick', elapsed)
		this.cancelRaf = throttleToNextFrame(this.tick)
	}

	@bind
	dispose() {
		this.isPaused = true
		this.cancelRaf?.()
		this.listeners.clear()
	}
}
