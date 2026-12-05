import { publicApi } from './client';
import type { ApiSuccessResponse, HealthReport } from '../types/api';

export const healthApi = {
  async getHealth(): Promise<HealthReport> {
    const res =
      await publicApi.get<ApiSuccessResponse<HealthReport>>('/health');
    return res.data.data;
  },
};
