import { dialog, ipcMain } from 'electron';
import { OrderIpcChannel, formatIpcError } from '../shared/ipc.ts';
import type {
  CreateOrderFromPreviewRequest,
  OrderListFilters,
  UpdateOrderNoteRequest,
  UpdateOrderStatusRequest,
} from '../shared/order.ts';
import { chooseExcelFile } from './excel-file-service.ts';
import { getActiveDb } from './company-manager.ts';
import {
  createOrderFromPreview,
  getOrder,
  listOrders,
  relocateOrderExcelFile,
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
