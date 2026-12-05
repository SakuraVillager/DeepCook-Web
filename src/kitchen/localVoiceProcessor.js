class MicrophoneCapture extends AudioWorkletProcessor {
  buffer = new Float32Array(4096)
  used = 0
  quiet = 0
  preRoll = []

  send(block) {
    this.port.postMessage(block, [block.buffer])
  }

  flush() {
    const block = this.buffer
    this.buffer = new Float32Array(block.length)
    this.used = 0
    let energy = 0
    for (const sample of block) energy += sample * sample
    if (energy / block.length >= 0.000001) {
      for (const previous of this.preRoll) this.send(previous)
      this.preRoll.length = 0
      this.quiet = 0
      this.send(block)
    } else if (this.quiet < sampleRate * 2.5) {
      // Give the decoder time to recognize the end of an utterance.
      this.quiet += block.length
      this.send(block)
    } else {
      this.preRoll.push(block)
      if (this.preRoll.length > 3) this.preRoll.shift()
    }
  }

  process(inputs) {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    let offset = 0
    while (offset < channel.length) {
      const count = Math.min(channel.length - offset, this.buffer.length - this.used)
      this.buffer.set(channel.subarray(offset, offset + count), this.used)
      this.used += count
      offset += count
      if (this.used === this.buffer.length) this.flush()
    }
    return true
  }
}

registerProcessor('deepcook-microphone', MicrophoneCapture)
