import { dialog, ipcMain } from 'electron';
import { OrderIpcChannel, formatIpcError } from '../../shared/ipc.ts';
import type {
  ConfirmOrderDeliveryRequest,
  ConfirmOrderExcelSyncRequest,
  CreateOrderFromPreviewRequest,
  DeleteOrderRequest,
  DeleteOrderTransactionRequest,
  OrderListFilters,
  PreviewOrderExcelSyncRequest,
  RecordOrderTransactionRequest,
  UpdateOrderNoteRequest,
  UpdateOrderDetailsRequest,
  UpdateOrderStatusRequest,
} from '../../shared/orders/order.ts';
import { chooseExcelFile } from '../excel/excel-file-service.ts';
import { getActiveDb } from '../company-manager.ts';
import {
  createOrderFromPreview,
  confirmOrderDelivery,
  confirmOrderExcelSync,
  deleteOrder,
  deleteOrderTransaction,
  getOrder,
  listOrders,
  previewOrderExcelSync,
  recordOrderTransaction,
  relocateOrderExcelFile,
  updateOrderDetails,
  updateOrderNote,
  updateOrderStatus,
} from './order-service.ts';

function assertObject(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function assertPositiveId(value: unknown, field: string) {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new Error(`${field} must be a positive integer`);
  }
  return value as number;
}

export function registerOrderHandlers() {
  ipcMain.handle(OrderIpcChannel.List, async (_event, filters?: OrderListFilters) => {
    try {
      if (filters !== undefined) {
        assertObject(filters, 'filters');
      }
      return listOrders(getActiveDb(), filters ?? {});
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(OrderIpcChannel.Get, async (_event, orderId: number) => {
    try {
      return getOrder(getActiveDb(), assertPositiveId(orderId, 'order_id'));
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(
    OrderIpcChannel.Delete,
    async (_event, payload: DeleteOrderRequest) => {
      try {
        assertObject(payload, 'payload');
        const orderId = assertPositiveId(payload.orderId, 'order_id');
        return deleteOrder(getActiveDb(), orderId);
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.CreateFromPreview,
    async (_event, payload: CreateOrderFromPreviewRequest) => {
      try {
        assertObject(payload, 'payload');
        if (!payload.preview || typeof payload.preview !== 'object') {
          throw new Error('preview is required');
        }
        return createOrderFromPreview(getActiveDb(), payload);
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.UpdateDetails,
    async (_event, payload: UpdateOrderDetailsRequest) => {
      try {
        assertObject(payload, 'payload');
        const orderId = assertPositiveId(payload.orderId, 'order_id');
        return updateOrderDetails(getActiveDb(), { ...payload, orderId });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.UpdateNote,
    async (_event, payload: UpdateOrderNoteRequest) => {
      try {
        assertObject(payload, 'payload');
        const orderId = assertPositiveId(payload.orderId, 'order_id');
        if (payload.note !== null && typeof payload.note !== 'string') {
          throw new Error('note must be text or null');
        }
        return updateOrderNote(getActiveDb(), { orderId, note: payload.note });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.UpdateStatus,
    async (_event, payload: UpdateOrderStatusRequest) => {
      try {
        assertObject(payload, 'payload');
        const orderId = assertPositiveId(payload.orderId, 'order_id');
        return updateOrderStatus(getActiveDb(), { ...payload, orderId });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.ConfirmDelivery,
    async (_event, payload: ConfirmOrderDeliveryRequest) => {
      try {
        assertObject(payload, 'payload');
        const orderId = assertPositiveId(payload.orderId, 'order_id');
        if (typeof payload.deliveryDate !== 'string') {
          throw new Error('delivery_date must be text');
        }
        return confirmOrderDelivery(getActiveDb(), {
          orderId,
          deliveryDate: payload.deliveryDate,
        });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.RecordTransaction,
    async (_event, payload: RecordOrderTransactionRequest) => {
      try {
        assertObject(payload, 'payload');
        const orderId = assertPositiveId(payload.orderId, 'order_id');
        return recordOrderTransaction(getActiveDb(), {
          orderId,
          type: payload.type,
          amountFen: payload.amountFen,
          note: payload.note ?? null,
        });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.DeleteTransaction,
    async (_event, payload: DeleteOrderTransactionRequest) => {
      try {
        assertObject(payload, 'payload');
        const transactionId = assertPositiveId(payload.transactionId, 'transaction_id');
        return deleteOrderTransaction(getActiveDb(), transactionId);
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.PreviewExcelSync,
    async (_event, payload: PreviewOrderExcelSyncRequest) => {
      try {
        assertObject(payload, 'payload');
        const orderId = assertPositiveId(payload.orderId, 'order_id');
        return await previewOrderExcelSync(getActiveDb(), { orderId });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.ConfirmExcelSync,
    async (_event, payload: ConfirmOrderExcelSyncRequest) => {
      try {
        assertObject(payload, 'payload');
        const orderId = assertPositiveId(payload.orderId, 'order_id');
        if (!payload.expectedOld || typeof payload.expectedOld !== 'object') {
          throw new Error('expected_old is required');
        }
        return await confirmOrderExcelSync(getActiveDb(), {
          orderId,
          expectedOld: payload.expectedOld,
        });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    OrderIpcChannel.RelocateExcelFile,
    async (_event, orderId: number) => {
      try {
        return await relocateOrderExcelFile(getActiveDb(), {
          orderId: assertPositiveId(orderId, 'order_id'),
          chooseFile: () => chooseExcelFile(dialog),
        });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );
}
