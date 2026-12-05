import { SetMetadata } from '@nestjs/common';
import { SKIP_RESPONSE_ENVELOPE_KEY } from '../constants/roles.constants.js';

export const SkipResponseEnvelope = (): ReturnType<typeof SetMetadata> =>
  SetMetadata(SKIP_RESPONSE_ENVELOPE_KEY, true);
