import { publicApi, tenantApi } from './client';
import type {
  ApiSuccessResponse,
  AuthResponse,
  AuthTokens,
  PlatformAdminProfile,
  UserProfile,
} from '../types/api';

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export type TeamLoginResponse =
  | {
      accountType: 'BUSINESS_USER';
      user: UserProfile;
      tokens: AuthTokens;
    }
  | {
      accountType: 'PLATFORM_ADMIN';
      admin: PlatformAdminProfile;
      tokens: AuthTokens;
    };

export const authApi = {
  async register(payload: RegisterPayload): Promise<AuthResponse> {
    const res = await publicApi.post<ApiSuccessResponse<AuthResponse>>(
      '/auth/register',
      payload,
    );
    return res.data.data;
  },

  async login(payload: LoginPayload): Promise<AuthResponse> {
    const res = await publicApi.post<ApiSuccessResponse<AuthResponse>>(
      '/auth/login',
      payload,
    );
    return res.data.data;
  },

  async teamLogin(payload: LoginPayload): Promise<TeamLoginResponse> {
    const res = await publicApi.post<ApiSuccessResponse<TeamLoginResponse>>(
      '/auth/team-login',
      payload,
    );
    return res.data.data;
  },

  async getGoogleAuthStatus(): Promise<{ configured: boolean }> {
    const res =
      await publicApi.get<ApiSuccessResponse<{ configured: boolean }>>(
        '/auth/google/status',
      );
    return res.data.data;
  },

  async getGoogleAuthUrl(
    returnPath: '/login' | '/register' = '/login',
  ): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const res = await publicApi.get<
      ApiSuccessResponse<{ authorizationUrl: string; expiresInSeconds: number }>
    >('/auth/google', { params: { returnPath } });
    return res.data.data;
  },

  async exchangeGoogleAuthCode(code: string): Promise<AuthResponse> {
    const res = await publicApi.post<ApiSuccessResponse<AuthResponse>>(
      '/auth/google/exchange',
      { code },
    );
    return res.data.data;
  },

  async logout(refreshToken: string): Promise<{ revoked: boolean }> {
    const res = await tenantApi.post<ApiSuccessResponse<{ revoked: boolean }>>(
      '/auth/logout',
      { refreshToken },
    );
    return res.data.data;
  },

  async logoutAll(): Promise<{ revokedSessionsCount: number }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{ revokedSessionsCount: number }>
    >('/auth/logout-all');
    return res.data.data;
  },

  async requestPasswordReset(email: string): Promise<{ message: string }> {
    const res = await publicApi.post<ApiSuccessResponse<{ message: string }>>(
      '/auth/password-reset/request',
      { email },
    );
    return res.data.data;
  },

  async confirmPasswordReset(payload: {
    token: string;
    newPassword: string;
  }): Promise<{ message: string }> {
    const res = await publicApi.post<ApiSuccessResponse<{ message: string }>>(
      '/auth/password-reset/confirm',
      payload,
    );
    return res.data.data;
  },

  async requestEmailVerification(): Promise<{ message: string }> {
    const res = await tenantApi.post<ApiSuccessResponse<{ message: string }>>(
      '/auth/email-verification/request',
    );
    return res.data.data;
  },

  async confirmEmailVerification(token: string): Promise<{ message: string }> {
    const res = await publicApi.post<ApiSuccessResponse<{ message: string }>>(
      '/auth/email-verification/confirm',
      { token },
    );
    return res.data.data;
  },
};
