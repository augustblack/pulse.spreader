import { createSignal, onMount, createEffect, For } from 'solid-js'

const numTracks = 4

function App() {
  const [audioContext, setAudioContext] = createSignal<AudioContext | null>(null)
  const [audioBuffer, setAudioBuffer] = createSignal<AudioBuffer | null>(null)
  const [isPlaying, setIsPlaying] = createSignal(false)
  const [grainDuration, setGrainDuration] = createSignal(500) // x microseconds
  const [loadingStatus, setLoadingStatus] = createSignal<string>('No audio loaded')
  const [selectedFile, setSelectedFile] = createSignal<File | null>(null)
  const [isRendering, setIsRendering] = createSignal(false)
  const [renderProgress, setRenderProgress] = createSignal(0)
  const [outputFormat, setOutputFormat] = createSignal<'wav' | 'mp3' | 'opus'>('wav')
  const [supportedFormats, setSupportedFormats] = createSignal<Array<{ value: 'wav' | 'mp3' | 'opus', label: string }>>([{ value: 'wav', label: 'WAV (Uncompressed)' }])

  const trackRefs: HTMLAudioElement[] = []
  const mediaStreamDestinations: MediaStreamAudioDestinationNode[] = []
  const gainNodes: GainNode[] = []

  onMount(() => {
    const ctx = new AudioContext()
    setAudioContext(ctx)

    checkFormatSupport()
    tryLoadDefaultAudio()
  })

  const checkFormatSupport = () => {
    const formats: Array<{ value: 'wav' | 'mp3' | 'opus', label: string, mimeType?: string }> = [
      { value: 'wav', label: 'WAV (Uncompressed)' },
      { value: 'mp3', label: 'MP3 (128kbps)', mimeType: 'audio/mpeg' },
      { value: 'opus', label: 'OPUS (96kbps)', mimeType: 'audio/ogg;codecs=opus' }
    ]

    const supported = formats.filter(format => {
      if (format.value === 'wav') return true // WAV is always supported
      return MediaRecorder.isTypeSupported(format.mimeType!)
    })

    setSupportedFormats(supported)

    // Ensure current format is supported, fallback to wav if not
    if (!supported.some(f => f.value === outputFormat())) {
      setOutputFormat('wav')
    }
  }

  const tryLoadDefaultAudio = async () => {
    setLoadingStatus('Looking for audio files...')

    const audioFormats = [
      '/audio.opus',
      '/audio.mp3',
      '/audio.wav',
      '/audio.ogg',
      '/audio.m4a'
    ]

    for (const url of audioFormats) {
      try {
        setLoadingStatus(`Checking ${url}...`)
        const buffer = await loadAudioFromUrl(url)
        setAudioBuffer(buffer)
        setLoadingStatus(`✓ Loaded ${url} successfully`)
        return
      } catch (error) {
        // Silently continue to next format - don't log encoding errors
        continue
      }
    }

    setLoadingStatus('💡 No audio files found. Upload a file below to get started.')
  }

  const loadAudioFromUrl = (url: string) => {
    const audioCtx = audioContext()
    if (!audioCtx) return Promise.reject('No audio context')

    return fetch(url)
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.arrayBuffer()
      })
      .then(data => audioCtx.decodeAudioData(data))
  }

  const loadAudioFromFile = (file: File) => {
    const audioCtx = audioContext()
    if (!audioCtx) return Promise.reject('No audio context')

    setLoadingStatus(`Loading ${file.name}...`)

    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(file)
    })
      .then(data => audioCtx.decodeAudioData(data))
      .then(buffer => {
        setAudioBuffer(buffer)
        setLoadingStatus(`Loaded ${file.name} successfully`)
        return buffer
      })
      .catch(error => {
        setLoadingStatus(`Failed to load ${file.name}: ${error.message}`)
        throw error
      })
  }

  const handleFileUpload = (event: Event) => {
    const target = event.target as HTMLInputElement
    const file = target.files?.[0]

    if (file) {
      setSelectedFile(file)
      loadAudioFromFile(file)
        .catch(error => console.error('Upload failed:', error))
    }
  }

  const createAudioGraph = () => {
    const ctx = audioContext()
    const buffer = audioBuffer()
    if (!ctx || !buffer) return

    const x = grainDuration() / 1000 // convert to seconds
    const hopSize = (numTracks / 2) * x
    const trackOffset = x / 2

    // Clear existing nodes
    gainNodes.length = 0
    mediaStreamDestinations.length = 0

    for (let i = 0; i < numTracks; i++) {
      // Create source node
      const source = ctx.createBufferSource()
      source.buffer = buffer

      // Create gain node for this track
      const gainNode = ctx.createGain()
      gainNode.gain.value = 0
      gainNodes.push(gainNode)

      // Create destination for this track
      const destination = ctx.createMediaStreamDestination()
      mediaStreamDestinations.push(destination)

      // Connect nodes
      source.connect(gainNode)
      gainNode.connect(destination)

      // Set up the audio element for this track
      if (trackRefs[i]) {
        trackRefs[i].srcObject = destination.stream
      }

      // Start the source
      source.start(0)

      // Schedule windowed gain envelopes
      scheduleGainEnvelopes(gainNode, i, x, hopSize, trackOffset, ctx.currentTime, buffer.duration)
    }
  }

  const generateHammingWindow = (length: number): Float32Array => {
    const window = new Float32Array(length)
    for (let i = 0; i < length; i++) {
      window[i] = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (length - 1))
    }
    return window
  }

  const scheduleGainEnvelopes = (
    gainNode: GainNode,
    trackIndex: number,
    grainDur: number,
    hopSize: number,
    trackOffset: number,
    startTime: number,
    fileDuration: number
  ) => {
    const initialOffset = trackIndex * trackOffset
    let currentTime = startTime + initialOffset

    // Calculate number of grains needed to cover the entire file
    // We need grains until the last grain completes after the file ends
    const totalDurationTocover = fileDuration + grainDur // Add one grain duration for overlap
    const numGrains = Math.ceil(totalDurationTocover / hopSize)

    // Generate Hamming window curve (higher resolution for smoother curve)
    const windowLength = 256 // Higher resolution for smoother curve
    const hammingWindow = generateHammingWindow(windowLength)

    // Schedule calculated number of grains
    for (let grain = 0; grain < numGrains; grain++) {
      const grainStartTime = currentTime + (grain * hopSize)

      // Set initial value to 0
      gainNode.gain.setValueAtTime(0, grainStartTime)

      // Apply Hamming window shape using setValueCurveAtTime
      gainNode.gain.setValueCurveAtTime(hammingWindow, grainStartTime, grainDur)

      // Ensure clean transition to next grain (set to 0 at the end)
      gainNode.gain.setValueAtTime(0, grainStartTime + grainDur)
    }
  }

  const playAll = () => {
    if (isPlaying()) return

    const ctx = audioContext()
    if (!ctx) return

    if (ctx.state === 'suspended') {
      ctx.resume()
        .then(() => {
          createAudioGraph()
          setIsPlaying(true)

          // Play all audio elements
          trackRefs.forEach(audio => {
            if (audio) audio.play()
          })
        })
    } else {
      createAudioGraph()
      setIsPlaying(true)

      // Play all audio elements
      trackRefs.forEach(audio => {
        if (audio) audio.play()
      })
    }
  }

  const stopAll = () => {
    setIsPlaying(false)
    trackRefs.forEach(audio => {
      if (audio) {
        audio.pause()
        audio.currentTime = 0
      }
    })
  }

  const audioBufferToWav = (buffer: AudioBuffer): Blob => {
    const length = buffer.length
    const numberOfChannels = buffer.numberOfChannels
    const sampleRate = buffer.sampleRate
    const bytesPerSample = 2
    const blockAlign = numberOfChannels * bytesPerSample
    const byteRate = sampleRate * blockAlign
    const dataSize = length * blockAlign
    const bufferSize = 44 + dataSize

    const arrayBuffer = new ArrayBuffer(bufferSize)
    const view = new DataView(arrayBuffer)

    // WAV header
    const writeString = (offset: number, string: string) => {
      for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i))
      }
    }

    writeString(0, 'RIFF')
    view.setUint32(4, bufferSize - 8, true)
    writeString(8, 'WAVE')
    writeString(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, numberOfChannels, true)
    view.setUint32(24, sampleRate, true)
    view.setUint32(28, byteRate, true)
    view.setUint16(32, blockAlign, true)
    view.setUint16(34, 16, true)
    writeString(36, 'data')
    view.setUint32(40, dataSize, true)

    // Convert float samples to 16-bit PCM
    let offset = 44
    for (let i = 0; i < length; i++) {
      for (let channel = 0; channel < numberOfChannels; channel++) {
        const sample = Math.max(-1, Math.min(1, buffer.getChannelData(channel)[i]))
        view.setInt16(offset, sample * 0x7FFF, true)
        offset += 2
      }
    }

    return new Blob([arrayBuffer], { type: 'audio/wav' })
  }

  const renderTrack = async (trackIndex: number): Promise<AudioBuffer> => {
    const buffer = audioBuffer()
    if (!buffer) throw new Error('No audio buffer')

    const x = grainDuration() / 1000
    const hopSize = (numTracks / 2) * x
    const trackOffset = x / 2
    const renderDuration = buffer.duration + x + (trackIndex * trackOffset)

    // Create offline context for rendering
    const offlineContext = new OfflineAudioContext(
      buffer.numberOfChannels,
      Math.ceil(renderDuration * buffer.sampleRate),
      buffer.sampleRate
    )

    // Create source and gain nodes
    const source = offlineContext.createBufferSource()
    source.buffer = buffer
    const gainNode = offlineContext.createGain()
    gainNode.gain.value = 0

    // Connect nodes
    source.connect(gainNode)
    gainNode.connect(offlineContext.destination)

    // Schedule gain envelopes
    scheduleGainEnvelopes(gainNode, trackIndex, x, hopSize, trackOffset, 0, buffer.duration)

    // Start source
    source.start(0)

    // Render
    return offlineContext.startRendering()
  }

  const encodeToFormat = async (buffer: AudioBuffer, format: 'wav' | 'mp3' | 'opus'): Promise<Blob> => {
    console.log('format', format)
    if (format === 'wav') {
      return audioBufferToWav(buffer)
    }

    // For MP3 and OPUS, use MediaRecorder with MediaStream
    const ctx = new AudioContext({ sampleRate: buffer.sampleRate })
    const source = ctx.createBufferSource()
    source.buffer = buffer

    const destination = ctx.createMediaStreamDestination()
    source.connect(destination)

    const mimeType = format === 'mp3' ? 'audio/mpeg' : 'audio/ogg;codecs=opus'

    if (!MediaRecorder.isTypeSupported(mimeType)) {
      throw new Error(`${format || 'Unknown format'} encoding not supported in this browser`)
    }

    const recorder = new MediaRecorder(destination.stream, {
      mimeType,
      audioBitsPerSecond: format === 'mp3' ? 128000 : 96000
    })

    const chunks: Blob[] = []

    return new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      }

      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mimeType })
        ctx.close()
        resolve(blob)
      }

      recorder.onerror = (event) => {
        ctx.close()
        reject(event.error)
      }

      recorder.start()
      source.start(0)

      // Stop recording when audio finishes
      setTimeout(() => {
        recorder.stop()
      }, (buffer.duration + 0.1) * 1000)
    })
  }

  const downloadAllTracks = async () => {
    const selectedFormat = outputFormat()
    const buffer = audioBuffer()
    if (!buffer || isRendering()) return

    setIsRendering(true)
    setRenderProgress(0)

    const sf = selectedFile()?.name
    console.log('selectedFile', sf)
    const tmp = sf ? sf.split(".") : null
    const stem = tmp && tmp[0]
      ? tmp[0].trim()
      : "output"

    try {
      for (let i = 0; i < numTracks; i++) {
        setRenderProgress(Math.round((i / numTracks) * 100))

        const renderedBuffer = await renderTrack(i)
        const encodedBlob = await encodeToFormat(renderedBuffer, selectedFormat)

        // Create download link
        const url = URL.createObjectURL(encodedBlob)
        const link = document.createElement('a')
        link.href = url
        link.download = `${stem}-${i + 1}.${selectedFormat}`
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        URL.revokeObjectURL(url)

        // Small delay between downloads
        await new Promise(resolve => setTimeout(resolve, 100))
      }

      setRenderProgress(100)
    } catch (error) {
      console.error('Render failed:', error)
    } finally {
      setIsRendering(false)
      setTimeout(() => setRenderProgress(0), 2000)
    }
  }

  return (
    <>
      <div class="p-8 space-y-6">
        <div class="card bg-base-100 shadow-xl">
          <div class="card-body">
            <h2 class="card-title">Pulse Spreader</h2>
            <p>Web Audio granular synthesis with {numTracks} offset tracks</p>

            <div class="alert alert-info mb-4">
              <div class="flex items-center">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" class="stroke-current shrink-0 w-6 h-6"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
                <span class="ml-2">{loadingStatus()}</span>
              </div>
            </div>

            <div class="form-control mb-4">
              <label class="label">
                <span class="label-text">Upload Audio File</span>
              </label>
              <input
                type="file"
                accept="audio/*"
                class="file-input file-input-bordered w-full"
                onChange={handleFileUpload}
              />
              <label class="label">
                <span class="label-text-alt">Supports: MP3, WAV, OGG, OPUS, M4A</span>
              </label>
            </div>

            <div class="form-control">
              <label class="label">
                <span class="label-text">Grain Duration (microseconds)</span>
              </label>
              <input
                type="range"
                min="10"
                max="1000"
                value={grainDuration()}
                class="range range-primary"
                onInput={(e) => setGrainDuration(parseInt(e.target.value))}
              />
              <span class="label-text-alt">{grainDuration()}μs</span>
            </div>

            <div class="form-control">
              <label class="label">
                <span class="label-text">Output Format</span>
              </label>
              <select
                class="select select-bordered w-full max-w-xs"
                value={outputFormat()}
                onChange={(e) => setOutputFormat(e.target.value as 'wav' | 'mp3' | 'opus')}
              >
                <For each={supportedFormats()}>
                  {(format) => (
                    <option value={format.value}>{format.label}</option>
                  )}
                </For>
              </select>
            </div>

            <div class="card-actions justify-center space-x-4">
              <button
                class="btn btn-primary"
                onClick={playAll}
                disabled={!audioBuffer() || isPlaying()}
              >
                Play All Tracks
              </button>
              <button
                class="btn btn-secondary"
                onClick={stopAll}
                disabled={!isPlaying()}
              >
                Stop
              </button>
              <button
                class="btn btn-accent"
                onClick={downloadAllTracks}
                disabled={!audioBuffer() || isRendering()}
              >
                {isRendering() ? `Rendering... ${renderProgress()}%` : 'Download All Tracks'}
              </button>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          <For each={Array(numTracks).fill(0)}>
            {(_, index) => (
              <div class="card bg-base-200 shadow-md">
                <div class="card-body p-4">
                  <h3 class="card-title text-sm">Track {index() + 1}</h3>
                  <audio
                    ref={(el) => trackRefs[index()] = el}
                    controls
                    class="w-full"
                    preload="none"
                  />
                  <div class="text-xs opacity-70">
                    Offset: {((index() * grainDuration() / 1000) / 2).toFixed(3)}s
                  </div>
                </div>
              </div>
            )}
          </For>
        </div>
      </div>
    </>
  )
}

export default App
