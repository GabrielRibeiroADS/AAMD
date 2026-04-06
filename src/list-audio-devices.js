import { listAudioDevices } from "./audio-devices.js";

async function main() {
  const result = await listAudioDevices();

  if (result.devices.length > 0) {
    console.log("[audio] dispositivos encontrados:");
    for (const device of result.devices) {
      console.log(`- ${device.label}`);
    }
    return;
  }

  console.log(result.rawOutput);
}

main().catch((error) => {
  console.error(
    `Nao foi possivel listar os dispositivos de audio. ${error.message}`,
  );
  process.exit(1);
});
