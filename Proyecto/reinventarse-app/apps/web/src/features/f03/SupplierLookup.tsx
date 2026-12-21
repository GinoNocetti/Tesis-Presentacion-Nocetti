import type { Supplier, SupplierList } from "@reinventarse/contracts";
import { PageNavigation } from "../../shared/ui/PageNavigation.js";
import {
  SupplierCombobox,
  type SupplierComboboxProps,
} from "../../shared/ui/SupplierCombobox.js";

export interface SupplierLookupProps extends Omit<
  SupplierComboboxProps<Supplier>,
  "data" | "pagination"
> {
  readonly data?: SupplierList | undefined;
  readonly onPageChange: (page: number) => void;
}

export function SupplierLookup({
  data,
  onPageChange,
  ...props
}: SupplierLookupProps) {
  const pageCount = data
    ? Math.max(1, Math.ceil(data.total / data.pageSize))
    : 1;
  return (
    <SupplierCombobox
      {...props}
      data={data ? { items: data.data, total: data.total } : undefined}
      pagination={
        data && pageCount > 1 ? (
          <PageNavigation
            label="Paginación de proveedoras sugeridas"
            page={data.page}
            onPrevious={data.page > 1 ? () => onPageChange(data.page - 1) : undefined}
            onNext={data.page < pageCount ? () => onPageChange(data.page + 1) : undefined}
          />
        ) : null
      }
    />
  );
}
