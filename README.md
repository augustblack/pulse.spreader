# Pulse Spreader - Granular Audio Synthesis Web App

## Overview

Pulse Spreader is a web-based granular audio synthesis application built with Solid.js, TypeScript, and the Web Audio API. It takes a single audio file and creates 7 separate tracks with offset granular windowing effects, allowing for complex rhythmic and textural transformations of the source material.

## Core Concept

The application implements a granular synthesis technique where:
- A single audio file is processed through 7 parallel tracks
- Each track applies windowed gain envelopes (Hamming windows) to create "grains"
- Tracks are temporally offset to create a spreading/phasing effect
- The result is 7 synchronized but offset audio streams

## Technical Architecture

### Framework & Dependencies
- **Build Tool**: Vite
- **Framework**: Solid.js with TypeScript
- **Styling**: TailwindCSS + DaisyUI
- **Audio Processing**: Web Audio API (AudioContext, OfflineAudioContext, MediaRecorder)

### Key Components

#### 1. Audio Loading System
- **Multi-format support**: Automatically tries OPUS → MP3 → WAV → OGG → M4A
- **File upload fallback**: If no files found in public directory, provides upload interface
- **Error handling**: Graceful failure with user-friendly status messages
- **Format validation**: Uses `decodeAudioData()` to ensure valid audio files

#### 2. Granular Synthesis Engine

**Parameters:**
- `x` = grain duration (configurable: 10-1000 microseconds)
- `hopSize` = 7/2 * x (spacing between grain onsets)
- `trackOffset` = x/2 (temporal offset between tracks)

**Windowing:**
- Uses Hamming window function: `0.54 - 0.46 * cos(2πn/(N-1))`
- Applied via `setValueCurveAtTime()` with 256-point resolution
- Creates smooth 0→peak→0 gain envelopes for each grain

**Track Scheduling:**
- Track 1 starts at time 0
- Track 2 starts at time x/2
- Track 3 starts at time x
- Track N starts at time (N-1) * x/2

**Grain Calculation:**
- Number of grains = `ceil((fileDuration + grainDuration) / hopSize)`
- Ensures complete file coverage regardless of duration

#### 3. Real-time Playback System
- Creates 7 separate Web Audio graphs using `MediaStreamAudioDestinationNode`
- Each track has independent source → gain → destination chain
- Routes each track to separate HTML `<audio>` elements
- Synchronized playback via single "Play All Tracks" button

#### 4. Offline Rendering & Export
- Uses `OfflineAudioContext` for high-quality rendering
- Supports multiple output formats with browser compatibility checking
- **WAV**: Client-side encoding with proper RIFF headers (16-bit PCM)
- **MP3**: MediaRecorder with `audio/mpeg` (128kbps)
- **OPUS**: MediaRecorder with `audio/ogg;codecs=opus` (96kbps)

#### 5. Format Support Detection
- Pre-checks `MediaRecorder.isTypeSupported()` on app initialization
- Dynamically populates format dropdown with only supported options
- Automatic fallback to WAV if selected format becomes unavailable

## User Interface

### Main Controls
1. **Audio Loading**
   - Status indicator showing file detection/loading progress
   - File upload input with drag-and-drop support
   - Format support indicators

2. **Synthesis Parameters**
   - Grain duration slider (10-1000μs) with real-time preview
   - Track offset display showing calculated timing for each track

3. **Playback Controls**
   - Play All Tracks: Starts synchronized playback
   - Stop: Halts all tracks and resets position
   - Individual track controls via HTML audio elements

4. **Export Controls**
   - Format selector (dynamically populated based on browser support)
   - Download All Tracks button with progress indicator
   - Renders and downloads files as `output1.{format}` through `output7.{format}`

### Track Display
- Grid layout showing 7 individual track cards
- Each card displays:
  - Track number
  - HTML audio element with standard controls
  - Calculated temporal offset for that track

## Implementation Details

### Audio Processing Chain
```
AudioBuffer → BufferSourceNode → GainNode → MediaStreamDestinationNode → HTMLAudioElement
```

### Grain Scheduling Algorithm
```typescript
for (let grain = 0; grain < numGrains; grain++) {
  const grainStartTime = currentTime + (grain * hopSize)
  gainNode.gain.setValueAtTime(0, grainStartTime)
  gainNode.gain.setValueCurveAtTime(hammingWindow, grainStartTime, grainDur)
  gainNode.gain.setValueAtTime(0, grainStartTime + grainDur)
}
```

### WAV Encoding Structure
- Standard RIFF/WAVE format with 44-byte header
- 16-bit PCM audio data
- Supports mono and stereo files
- Proper little-endian byte ordering

### Error Handling
- Audio loading: Silent fallthrough to next format, user-friendly messages
- Format encoding: Pre-validation prevents unsupported format selection
- Rendering: Progress tracking with graceful failure recovery

## File Structure
```
src/
  app.tsx          # Main application component
  index.tsx        # App entry point

CLAUDE.md          # Project conventions and commands
PROJECT.md         # This documentation
```

## Usage Workflow

1. **Load Audio**: Upload file or place in public directory
2. **Configure**: Adjust grain duration via slider
3. **Preview**: Use "Play All Tracks" to hear the effect in real-time
4. **Export**: Select format and download all 7 processed tracks
5. **Use in DAW**: Import the 7 files for further mixing/arrangement

## Mathematical Relationships

- **Hop Size**: `(7/2) * grainDuration` - controls grain density
- **Track Offset**: `grainDuration/2` - creates temporal spreading
- **Total Spread**: `6 * (grainDuration/2) = 3 * grainDuration`
- **Grain Overlap**: Varies based on hop size vs grain duration ratio

## Browser Compatibility

- **Core Features**: All modern browsers with Web Audio API support
- **WAV Export**: Universal (client-side encoding)
- **MP3 Export**: Chrome, Firefox, Safari (MediaRecorder dependent)
- **OPUS Export**: Chrome, Firefox (Safari may not support)

## Potential Extensions

1. **Additional window functions**: Hann, Blackman, Kaiser
2. **Pitch shifting**: Playback rate modulation per track
3. **Spectral processing**: FFT-based grain manipulation
4. **MIDI control**: Real-time parameter automation
5. **Preset system**: Save/load parameter configurations
6. **Visual feedback**: Waveform display with grain positions
7. **Stereo processing**: Independent L/R channel processing

## Code Style Notes

- Functional programming paradigm
- Promise chaining over async/await
- Ternary operators for conditional logic
- No semicolons, no trailing whitespace
- Solid.js `<Show>` component for conditional rendering