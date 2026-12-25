import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { Schema } from '../../data/resource';
import { applySharedDue, buildPrompt, extractJson } from './prompts';

const bedrock = new BedrockRuntimeClient({});

export const handler: Schema['ai']['functionHandler'] = async (event) => {
  const { mode, input } = event.arguments;
  const spec = buildPrompt(mode, input);
  const modelId = spec.smart ? process.env.MODEL_SMART! : process.env.MODEL_FAST!;

  const res = await bedrock.send(
    new ConverseCommand({
      modelId,
      system: [{ text: spec.system }],
      messages: [{ role: 'user', content: [{ text: spec.user || '(empty)' }] }],
      inferenceConfig: { maxTokens: spec.maxTokens, temperature: 0.2 },
    }),
  );

  const text = res.output?.message?.content?.map((c) => c.text ?? '').join('') ?? '';
  const raw = extractJson(text);
  const parsed = mode === 'parse' ? applySharedDue(raw) : raw;
  console.log(JSON.stringify({ mode, modelId, usage: res.usage }));
  return JSON.stringify(parsed);
};
