/** Coach-facing wording for why the model skipped a play. `detail` is `<provider reason>: <message>` for model failures. */
export function skipReasonText(skip: { reason: string; detail: string }): { plain: string; code: string } {
  const colon = skip.detail.indexOf(':');
  const prefix = colon > 0 ? skip.detail.slice(0, colon).trim() : '';
  const code = skip.reason === 'provider_unavailable' && prefix ? prefix : skip.reason;
  switch (code) {
    case 'truncated_output':
      return { plain: 'the answer was cut off at the token limit', code };
    case 'invalid_model_output':
      return { plain: "the model's answer could not be read", code };
    case 'input_rejected':
      return { plain: 'the frames were not usable', code };
    case 'no_frames':
    case 'frame_extraction_failed':
      return { plain: 'no usable frames could be cut', code };
    case 'invalid_segment':
      return { plain: 'the play boundaries were not valid', code };
    case 'canceled':
      return { plain: 'the job was canceled before this play', code };
    default:
      // Never show a server address: keep only the readable part of the provider text, capped.
      return { plain: skip.detail.replace(/https?:\/\/\S+/g, '<model server>').replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<model server>').slice(0, 160) || 'no detail recorded', code };
  }
}
