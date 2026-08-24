import type {
  Company,
  CreateCompanyRequest,
  RecentCompany,
  UpdateCompanyRequest,
} from '@shared/company';
import {
  CreateCustomerRequest,
  Customer,
  UpdateCustomerRequest,
} from '@shared/customer';
import {
  CreateInvoiceSeriesRequest,
  InvoiceSeries,
  UpdateInvoiceSeriesRequest,
} from '@shared/invoice-series';
import {
  CreateTaxTemplateRequest,
  TaxTemplate,
  TaxType,
  UpdateTaxTemplateRequest,
} from '@shared/tax-template';
import {
  CreateDiscountTemplateRequest,
  DiscountTemplate,
  UpdateDiscountTemplateRequest,
} from '@shared/discount';
import {
  CreateItemRequest,
  UpdateItemRequest,
  ItemListParams,
  ItemListResponse,
  ItemWithTaxTemplates,
} from '@shared/item';
import {
  CreatePaymentMethodRequest,
  UpdatePaymentMethodRequest,
  PaymentMethod,
} from '@shared/payment-method';
import {
  CreateInvoiceRequest,
  UpdateInvoiceRequest,
  UpdateInvoiceStatusRequest,
  RecordPaymentRequest,
  InvoiceListParams,
  InvoiceListResponse,
  InvoiceWithDetails,
  InvoiceDashboardStats,
} from '@shared/invoice';
import {
  PaymentListParams,
  PaymentListResponse,
  PaymentWithDetails,
} from '@shared/payment';
import {
  InvoiceFormat,
  CreateInvoiceFormatRequest,
  UpdateInvoiceFormatRequest,
  RenderInvoiceRequest,
  RenderInvoiceResponse,
  GeneratePdfRequest,
  GeneratePdfResponse,
} from '@shared/invoice-format';
import {
  InvoiceReportParams,
  InvoiceReportResponse,
  PaymentReportParams,
  PaymentReportResponse,
  GstReportParams,
  GstReportResponse,
  ExportReportParams,
  ExportReportResponse,
} from '@shared/report';
import type {
  ExcelFileSelection,
  ExcelFileStatus,
  ExcelOrderPreview,
  ExcelResyncPreview,
  ExcelResyncRequest,
  ExcelTemplateProfile,
  ExcelRelocationResult,
} from '@shared/excel';
import type {
  ConfirmOrderDeliveryRequest,
  ConfirmOrderExcelSyncRequest,
  CreateOrderFromPreviewRequest,
  DeleteOrderRequest,
  DeleteOrderTransactionRequest,
  OrderDetailsView,
  OrderListFilters,
  OrderListResponse,
  OrderSnapshotView,
  PreviewOrderExcelSyncRequest,
  RecordOrderTransactionRequest,
  RelocateOrderExcelResponse,
  UpdateOrderDetailsRequest,
  UpdateOrderNoteRequest,
  UpdateOrderStatusRequest,
} from '@shared/order';
import type { WorkspaceStartupState } from '@shared/workspace';

declare global {
  interface Window {
    appApi?: {
      getVersion(): Promise<string>;
    };
    companyApi?: {
      createCompany(payload: CreateCompanyRequest): Promise<string>;
      openCompany(filePath: string): Promise<void>;
      getRecentCompanies(): Promise<RecentCompany[]>;
      chooseCompanyFile(): Promise<string | null>;
      getCompanyDetails(): Promise<Company>;
      closeCompany(): Promise<void>;
      updateCompany(payload: UpdateCompanyRequest): Promise<Company>;
    };
    customerApi?: {
      createCustomer(payload: CreateCustomerRequest): Promise<Customer>;
      getCustomer(id: number): Promise<Customer | undefined>;
      updateCustomer(payload: UpdateCustomerRequest): Promise<Customer>;
      listCustomers(): Promise<Customer[]>;
      listArchivedCustomers(): Promise<Customer[]>;
      archiveCustomer(id: number, name: string): Promise<boolean>;
      restoreCustomer(id: number, name: string): Promise<boolean>;
    };
    invoiceSeriesApi?: {
      createInvoiceSeries(
        payload: CreateInvoiceSeriesRequest
      ): Promise<InvoiceSeries>;
      getInvoiceSeries(id: number): Promise<InvoiceSeries | undefined>;
      updateInvoiceSeries(
        payload: UpdateInvoiceSeriesRequest
      ): Promise<InvoiceSeries>;
      listInvoiceSeries(): Promise<InvoiceSeries[]>;
      listArchivedInvoiceSeries(): Promise<InvoiceSeries[]>;
      archiveInvoiceSeries(id: number, name: string): Promise<boolean>;
      restoreInvoiceSeries(id: number, name: string): Promise<boolean>;
      setDefaultSeries(id: number): Promise<InvoiceSeries>;
      getNextNumber(id: number): Promise<number | null>;
      incrementNextNumber(id: number): Promise<InvoiceSeries>;
    };
    taxTemplateApi?: {
      createTaxTemplate(
        payload: CreateTaxTemplateRequest
      ): Promise<TaxTemplate>;
      getTaxTemplate(id: number): Promise<TaxTemplate | undefined>;
      updateTaxTemplate(
        payload: UpdateTaxTemplateRequest
      ): Promise<TaxTemplate>;
      listTaxTemplates(): Promise<TaxTemplate[]>;
      listArchivedTaxTemplates(): Promise<TaxTemplate[]>;
      listTaxTemplatesByType(taxType: TaxType): Promise<TaxTemplate[]>;
      archiveTaxTemplate(id: number, name: string): Promise<boolean>;
      restoreTaxTemplate(id: number, name: string): Promise<boolean>;
      setDefaultTaxTemplate(id: number): Promise<TaxTemplate>;
    };
    discountTemplateApi?: {
      createDiscountTemplate(
        payload: CreateDiscountTemplateRequest
      ): Promise<DiscountTemplate>;
      getDiscountTemplate(id: number): Promise<DiscountTemplate | undefined>;
      updateDiscountTemplate(
        payload: UpdateDiscountTemplateRequest
      ): Promise<DiscountTemplate>;
      listDiscountTemplates(): Promise<DiscountTemplate[]>;
      listArchivedDiscountTemplates(): Promise<DiscountTemplate[]>;
      archiveDiscountTemplate(id: number, name: string): Promise<boolean>;
      restoreDiscountTemplate(id: number, name: string): Promise<boolean>;
      setDefaultDiscountTemplate(id: number): Promise<DiscountTemplate>;
    };
    itemApi?: {
      createItem(payload: CreateItemRequest): Promise<ItemWithTaxTemplates>;
      getItem(id: number): Promise<ItemWithTaxTemplates | undefined>;
      updateItem(payload: UpdateItemRequest): Promise<ItemWithTaxTemplates>;
      listItems(params?: ItemListParams): Promise<ItemListResponse>;
      listArchivedItems(
        params?: Omit<ItemListParams, 'isActive'>
      ): Promise<ItemListResponse>;
      searchItems(search: string, limit?: number): Promise<ItemListResponse>;
      archiveItem(id: number, name: string): Promise<boolean>;
      restoreItem(id: number, name: string): Promise<boolean>;
    };
    paymentMethodApi?: {
      createPaymentMethod(
        payload: CreatePaymentMethodRequest
      ): Promise<PaymentMethod>;
      getPaymentMethod(id: number): Promise<PaymentMethod | undefined>;
      updatePaymentMethod(
        payload: UpdatePaymentMethodRequest
      ): Promise<PaymentMethod>;
      listPaymentMethods(): Promise<PaymentMethod[]>;
      listArchivedPaymentMethods(): Promise<PaymentMethod[]>;
      archivePaymentMethod(id: number, name: string): Promise<boolean>;
      restorePaymentMethod(id: number, name: string): Promise<boolean>;
      setDefaultPaymentMethod(id: number): Promise<PaymentMethod>;
    };
    invoiceApi?: {
      createInvoice(payload: CreateInvoiceRequest): Promise<InvoiceWithDetails>;
      getInvoice(id: number): Promise<InvoiceWithDetails | undefined>;
      updateInvoice(payload: UpdateInvoiceRequest): Promise<InvoiceWithDetails>;
      listInvoices(params?: InvoiceListParams): Promise<InvoiceListResponse>;
      updateInvoiceStatus(
        payload: UpdateInvoiceStatusRequest
      ): Promise<InvoiceWithDetails>;
      archiveInvoice(id: number, invoiceNumber: string): Promise<boolean>;
      restoreInvoice(id: number, invoiceNumber: string): Promise<boolean>;
      recordPayment(payload: RecordPaymentRequest): Promise<InvoiceWithDetails>;
      deletePayment(paymentId: number): Promise<InvoiceWithDetails | null>;
      getDashboardStats(): Promise<InvoiceDashboardStats>;
    };
    paymentApi?: {
      listPayments(params?: PaymentListParams): Promise<PaymentListResponse>;
      getPayment(id: number): Promise<PaymentWithDetails | null>;
      deletePayment(id: number): Promise<{ success: boolean }>;
    };
    invoiceFormatApi?: {
      createInvoiceFormat(
        payload: CreateInvoiceFormatRequest
      ): Promise<InvoiceFormat>;
      updateInvoiceFormat(
        payload: UpdateInvoiceFormatRequest
      ): Promise<InvoiceFormat>;
      getInvoiceFormat(id: number): Promise<InvoiceFormat | undefined>;
      listInvoiceFormats(): Promise<InvoiceFormat[]>;
      listActiveInvoiceFormats(): Promise<InvoiceFormat[]>;
      deleteInvoiceFormat(id: number): Promise<boolean>;
      duplicateInvoiceFormat(id: number): Promise<InvoiceFormat>;
      setDefaultInvoiceFormat(id: number): Promise<InvoiceFormat>;
      renderInvoice(
        payload: RenderInvoiceRequest
      ): Promise<RenderInvoiceResponse>;
      generatePdf(payload: GeneratePdfRequest): Promise<GeneratePdfResponse>;
      printInvoice(invoiceId: number, formatId?: number): Promise<boolean>;
      initializeDefaults(): Promise<boolean>;
    };
    reportApi?: {
      getInvoiceReport(params: InvoiceReportParams): Promise<InvoiceReportResponse>;
      getPaymentReport(params: PaymentReportParams): Promise<PaymentReportResponse>;
      getGstReport(params: GstReportParams): Promise<GstReportResponse>;
      exportReport(params: ExportReportParams): Promise<ExportReportResponse>;
    };
    excelApi?: {
      chooseExcelFile(): Promise<ExcelFileSelection>;
      checkExcelFile(filePath: string): Promise<ExcelFileStatus>;
      openExcelFile(filePath: string): Promise<{ opened: true; path: string }>;
      parseExcelPreview(
        sourcePath: string,
        profile?: ExcelTemplateProfile
      ): Promise<ExcelOrderPreview>;
      relocateExcelFile(
        oldPath: string,
        orderId?: number
      ): Promise<ExcelRelocationResult>;
      resyncExcelPreview(payload: ExcelResyncRequest): Promise<ExcelResyncPreview>;
    };
    orderApi?: {
      listOrders(filters?: OrderListFilters): Promise<OrderListResponse>;
      getOrder(orderId: number): Promise<OrderDetailsView>;
      createOrderFromPreview(
        payload: CreateOrderFromPreviewRequest
      ): Promise<OrderSnapshotView>;
      deleteOrder(payload: DeleteOrderRequest): Promise<{ deleted: true }>;
      updateDetails(payload: UpdateOrderDetailsRequest): Promise<OrderDetailsView>;
      updateNote(payload: UpdateOrderNoteRequest): Promise<OrderDetailsView>;
      updateStatus(payload: UpdateOrderStatusRequest): Promise<OrderDetailsView>;
      confirmDelivery(payload: ConfirmOrderDeliveryRequest): Promise<OrderDetailsView>;
      recordTransaction(payload: RecordOrderTransactionRequest): Promise<OrderDetailsView>;
      deleteTransaction(payload: DeleteOrderTransactionRequest): Promise<OrderDetailsView>;
      previewExcelSync(payload: PreviewOrderExcelSyncRequest): Promise<ExcelResyncPreview>;
      confirmExcelSync(payload: ConfirmOrderExcelSyncRequest): Promise<OrderDetailsView>;
      relocateExcelFile(orderId: number): Promise<RelocateOrderExcelResponse>;
    };
    workspaceApi?: {
      getStartupState(): Promise<WorkspaceStartupState>;
      selectDatabase(filePath: string): Promise<WorkspaceStartupState>;
      chooseDatabase(): Promise<{
        cancelled: boolean;
        state: WorkspaceStartupState;
      }>;
      getInfo(): Promise<{
        state: WorkspaceStartupState;
        documentsDirectory: string;
        backupDirectory: string;
      }>;
      manualBackup(): Promise<{
        path: string;
        databaseId: string;
        kind: 'manual';
      }>;
      listRecentBackups(): Promise<
        {
          backups: Array<{
            path: string;
            filename: string;
            createdAt: number;
            sizeBytes: number;
            kind: 'manual' | 'before-restore';
          }>;
          latestManualBackup: {
            path: string;
            filename: string;
            createdAt: number;
            sizeBytes: number;
            kind: 'manual';
          } | null;
        }
      >;
      deleteBackup(backupPath: string): Promise<{
        path: string;
        filename: string;
        kind: 'manual' | 'before-restore';
      }>;
      openBackupFolder(): Promise<{ opened: true; path: string }>;
      chooseRestoreBackup(): Promise<
        | { cancelled: true }
        | { cancelled: false; path: string }
      >;
      restoreBackup(backupPath: string): Promise<{
        restored: true;
        path: string;
        beforeRestoreBackupPath: string;
        restartMode: 'development' | 'packaged';
        message: string;
      }>;
    };
  }
}

export {};
