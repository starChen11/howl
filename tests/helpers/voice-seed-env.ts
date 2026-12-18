import { SEED_TTS_MAPPED_VOICE_IDS, type SeedTtsMappedVoiceId } from '@server/voice/volc-tts';

/**
 * CR-027：测试只用 10 个互异 S_TEST_* 假声线，经显式 env 注入。
 * 真实 S_ 值只在本机未入库的 .env，不在 src / tests 中出现。
 */
export const TEST_SEED_VOICE_IDS = [
  'S_TEST_VOICE_01',
  'S_TEST_VOICE_02',
  'S_TEST_VOICE_03',
  'S_TEST_VOICE_04',
  'S_TEST_VOICE_05',
  'S_TEST_VOICE_06',
  'S_TEST_VOICE_07',
  'S_TEST_VOICE_08',
  'S_TEST_VOICE_09',
  'S_TEST_VOICE_10',
] as const;

/** 按 vpack-01…vpack-10 顺序的逗号分隔 env 值。 */
export const TEST_VOLC_TTS_VOICE_IDS = TEST_SEED_VOICE_IDS.join(',');

export const TEST_SEED_VOICE_MAP = Object.fromEntries(
  SEED_TTS_MAPPED_VOICE_IDS.map((voiceId, index) => [voiceId, TEST_SEED_VOICE_IDS[index]]),
) as Readonly<Record<SeedTtsMappedVoiceId, string>>;

/** 显式注入的云端 env 夹具（不是真实 key，也不是真实声线 ID）。 */
export const TEST_VOLC_TTS_ENV = {
  VOLC_TTS_API_KEY: 'test-key-not-real',
  VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS,
} as const;
