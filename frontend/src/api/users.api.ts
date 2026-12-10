import { tenantApi } from './client';
import type { ApiSuccessResponse, UserProfile } from '../types/api';

export const usersApi = {
  async getMe(): Promise<UserProfile> {
    const res =
      await tenantApi.get<ApiSuccessResponse<UserProfile>>('/users/me');
    return res.data.data;
  },

  async updateMe(payload: { name: string }): Promise<UserProfile> {
    const res = await tenantApi.patch<ApiSuccessResponse<UserProfile>>(
      '/users/me',
      payload,
    );
    return res.data.data;
  },

  async changePassword(payload: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ revokedSessionsCount: number; mustChangePassword?: boolean }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{
        revokedSessionsCount: number;
        mustChangePassword?: boolean;
      }>
    >('/users/me/change-password', payload);
    return res.data.data;
  },
};
