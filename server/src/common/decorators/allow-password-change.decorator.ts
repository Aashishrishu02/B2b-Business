import { SetMetadata } from '@nestjs/common';
import { ALLOW_PASSWORD_CHANGE_KEY } from '../constants/roles.constants.js';

export const AllowPasswordChange = () =>
  SetMetadata(ALLOW_PASSWORD_CHANGE_KEY, true);
