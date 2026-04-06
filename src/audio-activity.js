import fsp from "node:fs/promises";

function readWavMetadata(buffer) {
  if (
    buffer.toString("ascii", 0, 4) !== "RIFF" ||
    buffer.toString("ascii", 8, 12) !== "WAVE"
  ) {
    throw new Error("Arquivo WAV invalido.");
  }

  let offset = 12;
  let sampleRate = 16000;
  let channels = 1;
  let bitsPerSample = 16;
  let audioFormat = 1;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString("ascii", offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const chunkDataOffset = offset + 8;

    if (chunkId === "fmt " && chunkSize >= 16) {
      audioFormat = buffer.readUInt16LE(chunkDataOffset);
      channels = buffer.readUInt16LE(chunkDataOffset + 2);
      sampleRate = buffer.readUInt32LE(chunkDataOffset + 4);
      bitsPerSample = buffer.readUInt16LE(chunkDataOffset + 14);
    }

    if (chunkId === "data") {
      dataOffset = chunkDataOffset;
      dataSize = chunkSize;
      break;
    }

    offset = chunkDataOffset + chunkSize + (chunkSize % 2);
  }

  return {
    audioFormat,
    channels,
    sampleRate,
    bitsPerSample,
    dataOffset,
    dataSize,
  };
}

export async function analyzeWavActivity(filePath) {
  const buffer = await fsp.readFile(filePath);
  const metadata = readWavMetadata(buffer);

  if (
    metadata.audioFormat !== 1 ||
    metadata.bitsPerSample !== 16 ||
    metadata.dataOffset === -1
  ) {
    return {
      supported: false,
      sampleCount: 0,
      rms: 1,
      peak: 1,
      durationMs: 0,
    };
  }

  const endOffset = Math.min(
    metadata.dataOffset + metadata.dataSize,
    buffer.length,
  );
  const sampleCount = Math.floor((endOffset - metadata.dataOffset) / 2);

  if (sampleCount <= 0) {
    return {
      supported: true,
      sampleCount: 0,
      rms: 0,
      peak: 0,
      durationMs: 0,
    };
  }

  let sumSquares = 0;
  let peak = 0;

  for (
    let offset = metadata.dataOffset;
    offset + 1 < endOffset;
    offset += 2
  ) {
    const sample = buffer.readInt16LE(offset) / 32768;
    const absolute = Math.abs(sample);
    sumSquares += sample * sample;
    if (absolute > peak) {
      peak = absolute;
    }
  }

  const rms = Math.sqrt(sumSquares / sampleCount);
  const durationMs =
    (sampleCount / (metadata.channels * metadata.sampleRate)) * 1000;

  return {
    supported: true,
    sampleCount,
    rms,
    peak,
    durationMs,
  };
}

export async function detectVoiceActivity(filePath, options = {}) {
  const result = await analyzeWavActivity(filePath);

  if (!result.supported) {
    return {
      ...result,
      active: true,
      skipped: false,
      reason: "unsupported",
    };
  }

  const rmsThreshold = Number(options.rmsThreshold ?? 0.0035);
  const peakThreshold = Number(options.peakThreshold ?? 0.02);
  const active =
    result.sampleCount > 0 &&
    (result.rms >= rmsThreshold || result.peak >= peakThreshold);

  return {
    ...result,
    active,
    skipped: !active,
    reason: active ? "voice" : "silence",
    rmsThreshold,
    peakThreshold,
  };
}

export function analyzePcm16Activity(
  pcmBuffer,
  {
    sampleRate = 16000,
    channels = 1,
  } = {},
) {
  const sampleCount = Math.floor(pcmBuffer.length / 2);

  if (sampleCount <= 0) {
    return {
      supported: true,
      sampleCount: 0,
      rms: 0,
      peak: 0,
      durationMs: 0,
      sampleRate,
      channels,
    };
  }

  let sumSquares = 0;
  let peak = 0;

  for (let offset = 0; offset + 1 < pcmBuffer.length; offset += 2) {
    const sample = pcmBuffer.readInt16LE(offset) / 32768;
    const absolute = Math.abs(sample);
    sumSquares += sample * sample;
    if (absolute > peak) {
      peak = absolute;
    }
  }

  const rms = Math.sqrt(sumSquares / sampleCount);
  const durationMs = (sampleCount / (channels * sampleRate)) * 1000;

  return {
    supported: true,
    sampleCount,
    rms,
    peak,
    durationMs,
    sampleRate,
    channels,
  };
}

export function detectVoiceActivityFromPcm(
  pcmBuffer,
  options = {},
) {
  const result = analyzePcm16Activity(pcmBuffer, options);
  const rmsThreshold = Number(options.rmsThreshold ?? 0.0035);
  const peakThreshold = Number(options.peakThreshold ?? 0.02);
  const active =
    result.sampleCount > 0 &&
    (result.rms >= rmsThreshold || result.peak >= peakThreshold);

  return {
    ...result,
    active,
    skipped: !active,
    reason: active ? "voice" : "silence",
    rmsThreshold,
    peakThreshold,
  };
}
