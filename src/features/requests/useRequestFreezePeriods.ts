import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/platform/query';
import { supabase } from '@/platform/supabase';
import {
  normalizeShiftCodes,
  type RequestFreezePeriod,
  type RequestFreezePeriodInput,
  type RequestFreezeScope,
} from './domain/freeze';

function mapFreezeRow(row: {
  id: number;
  label: string;
  start_date: string;
  end_date: string;
  scope: string;
  shift_codes: string[] | null;
  reason: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}): RequestFreezePeriod {
  const scope: RequestFreezeScope =
    row.scope === 'off_group' || row.scope === 'specific' ? row.scope : 'all';
  return {
    id: row.id,
    label: row.label,
    start_date: row.start_date,
    end_date: row.end_date,
    scope,
    shift_codes: normalizeShiftCodes(row.shift_codes ?? []),
    reason: row.reason,
    is_active: row.is_active,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function prepareFreezeMutationValues(input: RequestFreezePeriodInput) {
  const cleanLabel = input.label.trim();
  if (!cleanLabel) {
    throw new Error('Please enter a label for this freeze period.');
  }
  if (!input.start_date || !input.end_date) {
    throw new Error('Please select both start and end dates.');
  }
  if (input.end_date < input.start_date) {
    throw new Error('End date must be on or after the start date.');
  }
  const shiftCodes = input.scope === 'specific' ? normalizeShiftCodes(input.shift_codes ?? []) : [];
  if (input.scope === 'specific' && shiftCodes.length === 0) {
    throw new Error('Select at least one shift code for a specific-shift freeze.');
  }

  return {
    label: cleanLabel,
    start_date: input.start_date,
    end_date: input.end_date,
    scope: input.scope,
    shift_codes: shiftCodes,
    reason: input.reason?.trim() || null,
    is_active: input.is_active ?? true,
  };
}

export function useRequestFreezePeriodsQuery() {
  return useQuery({
    queryKey: queryKeys.requestFreezes.all,
    queryFn: async (): Promise<RequestFreezePeriod[]> => {
      const { data, error } = await supabase
        .from('request_freeze_periods')
        .select(
          'id, label, start_date, end_date, scope, shift_codes, reason, is_active, created_at, updated_at',
        )
        .order('is_active', { ascending: false })
        .order('start_date', { ascending: true })
        .order('id', { ascending: true });

      if (error) {
        throw new Error(`Failed to load request freeze periods: ${error.message}`);
      }
      return (data ?? []).map(mapFreezeRow);
    },
    staleTime: 60_000,
  });
}

export function useCreateRequestFreezePeriodMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: RequestFreezePeriodInput): Promise<RequestFreezePeriod> => {
      const values = prepareFreezeMutationValues(input);
      const { data, error } = await supabase
        .from('request_freeze_periods')
        .insert(values)
        .select(
          'id, label, start_date, end_date, scope, shift_codes, reason, is_active, created_at, updated_at',
        )
        .single();

      if (error) {
        throw new Error(`Failed to create freeze period: ${error.message}`);
      }
      return mapFreezeRow(data);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.requestFreezes.all });
    },
  });
}

export function useUpdateRequestFreezePeriodMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (
      payload: { id: number } & (
        ({ is_active: boolean } & Partial<RequestFreezePeriodInput>) | RequestFreezePeriodInput
      ),
    ): Promise<RequestFreezePeriod> => {
      const updateBody =
        'label' in payload && payload.label !== undefined
          ? prepareFreezeMutationValues(payload as RequestFreezePeriodInput)
          : { is_active: Boolean(payload.is_active) };

      const { data, error } = await supabase
        .from('request_freeze_periods')
        .update(updateBody)
        .eq('id', payload.id)
        .select(
          'id, label, start_date, end_date, scope, shift_codes, reason, is_active, created_at, updated_at',
        )
        .single();

      if (error) {
        throw new Error(`Failed to update freeze period: ${error.message}`);
      }
      return mapFreezeRow(data);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.requestFreezes.all });
    },
  });
}

export function useDeleteRequestFreezePeriodMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: number): Promise<number> => {
      const { error } = await supabase.from('request_freeze_periods').delete().eq('id', id);

      if (error) {
        throw new Error(`Failed to delete freeze period: ${error.message}`);
      }
      return id;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.requestFreezes.all });
    },
  });
}
