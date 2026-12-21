import { tenantApi } from './client';
import type {
  ApiSuccessResponse,
  BillingStatus,
  InvoiceItem,
  PaginatedBillingList,
  PaymentTransactionItem,
  Plan,
  Subscription,
  UsageSummary,
} from '../types/api';

export interface CheckoutOrderResult {
  transactionId: string;
  razorpayOrderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
  receipt: string;
  purpose: 'INITIAL_PURCHASE' | 'RENEWAL' | 'PLAN_UPGRADE';
  status: string;
  deduplicated: boolean;
}

export interface VerifyPaymentResult {
  verified: boolean;
  captured: boolean;
  deduplicated: boolean;
  transactionId: string;
  subscriptionId: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  status: string;
  amountPaise: number;
  currency: string;
  capturedAt: string | null;
}

export interface ChangePlanResult {
  action:
    | 'CHECKOUT_REQUIRED'
    | 'DOWNGRADE_SCHEDULED'
    | 'ACTIVATED_FREE'
    | 'NO_CHANGE';
  purpose?: 'INITIAL_PURCHASE' | 'RENEWAL' | 'PLAN_UPGRADE';
  planId?: string;
  amountPaise?: number;
  currency?: string;
  effectiveAt?: string;
  billingRule?: string;
  message?: string;
  subscription?: Subscription;
}

export const billingApi = {
  async listPlans(): Promise<Plan[]> {
    const res = await tenantApi.get<ApiSuccessResponse<Plan[]>>('/plans');
    return res.data.data;
  },

  async getOrganizationSubscription(
    organizationId: string,
  ): Promise<Subscription | null> {
    const res = await tenantApi.get<ApiSuccessResponse<Subscription | null>>(
      `/organizations/${organizationId}/subscription`,
    );
    return res.data.data;
  },

  async getOrganizationUsage(organizationId: string): Promise<UsageSummary> {
    const res = await tenantApi.get<ApiSuccessResponse<UsageSummary>>(
      `/organizations/${organizationId}/usage`,
    );
    return res.data.data;
  },

  async getOrganizationBillingStatus(
    organizationId: string,
  ): Promise<BillingStatus> {
    const res = await tenantApi.get<ApiSuccessResponse<BillingStatus>>(
      `/organizations/${organizationId}/billing/status`,
    );
    return res.data.data;
  },

  async listPayments(
    organizationId: string,
    params?: { page?: number; limit?: number },
  ): Promise<PaginatedBillingList<PaymentTransactionItem>> {
    const res = await tenantApi.get<
      ApiSuccessResponse<PaginatedBillingList<PaymentTransactionItem>>
    >(`/organizations/${organizationId}/billing/payments`, { params });
    return res.data.data;
  },

  async listInvoices(
    organizationId: string,
    params?: { page?: number; limit?: number },
  ): Promise<PaginatedBillingList<InvoiceItem>> {
    const res = await tenantApi.get<
      ApiSuccessResponse<PaginatedBillingList<InvoiceItem>>
    >(`/organizations/${organizationId}/billing/invoices`, { params });
    return res.data.data;
  },

  async downloadInvoicePdf(
    organizationId: string,
    invoiceId: string,
    invoiceNumber: string,
  ): Promise<void> {
    const res = await tenantApi.get<Blob>(
      `/organizations/${organizationId}/billing/invoices/${invoiceId}/download`,
      { responseType: 'blob' },
    );
    const url = URL.createObjectURL(res.data);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${invoiceNumber}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  async createCheckoutOrder(payload: {
    planId: string;
    purpose: 'INITIAL_PURCHASE' | 'RENEWAL' | 'PLAN_UPGRADE';
    idempotencyKey?: string;
  }): Promise<CheckoutOrderResult> {
    const res = await tenantApi.post<ApiSuccessResponse<CheckoutOrderResult>>(
      '/billing/checkout',
      payload,
    );
    return res.data.data;
  },

  async verifyPayment(payload: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }): Promise<VerifyPaymentResult> {
    const res = await tenantApi.post<ApiSuccessResponse<VerifyPaymentResult>>(
      '/billing/verify-payment',
      payload,
    );
    return res.data.data;
  },

  async changePlan(
    organizationId: string,
    payload: { planId: string; mode?: 'auto' | 'immediate' | 'period_end' },
  ): Promise<ChangePlanResult> {
    const res = await tenantApi.post<ApiSuccessResponse<ChangePlanResult>>(
      `/organizations/${organizationId}/billing/change-plan`,
      payload,
    );
    return res.data.data;
  },

  async cancelSubscription(
    organizationId: string,
    payload: { reason?: string; immediate?: boolean },
  ): Promise<Subscription> {
    const res = await tenantApi.post<ApiSuccessResponse<Subscription>>(
      `/organizations/${organizationId}/billing/cancel`,
      payload,
    );
    return res.data.data;
  },

  async resumeSubscription(organizationId: string): Promise<Subscription> {
    const res = await tenantApi.post<ApiSuccessResponse<Subscription>>(
      `/organizations/${organizationId}/billing/resume`,
    );
    return res.data.data;
  },

  async reconcilePayment(
    organizationId: string,
    payload: {
      transactionId?: string;
      razorpayOrderId?: string;
      razorpayPaymentId?: string;
    },
  ): Promise<{
    reconciled: boolean;
    changed: boolean;
    status: string;
    message?: string;
    invoiceNumber?: string | null;
  }> {
    const res = await tenantApi.post<
      ApiSuccessResponse<{
        reconciled: boolean;
        changed: boolean;
        status: string;
        message?: string;
        invoiceNumber?: string | null;
      }>
    >(`/organizations/${organizationId}/billing/reconcile`, payload);
    return res.data.data;
  },
};
