"use client"

import * as React from "react"

import {
  ColumnDef,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
} from "@tanstack/react-table"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/table"
import { DataTablePagination } from "../data-table/data-table-pagination"
import { CargoStatus } from "../../cargo/cargo-availability"

export interface DataTableMeta {
  setAtaAt:(requestId: string, newVal:string)=>void;
  updateCargo: (cargoUnitID: string, newName: string, newEmail: string) => void
  updateCargoStatus?: (cargoUnitID: string, newStatus: CargoStatus) => void
}

interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[]
  data: TData[]
  meta?: DataTableMeta
}

export function DataTable<TData, TValue>({ columns, data, meta}: DataTableProps<TData, TValue>) {
    const [pagination, setPagination] = React.useState({ pageIndex: 0, pageSize: 10 })

    const table = useReactTable({
        data,
        columns,
        meta: meta as DataTableMeta,
        getCoreRowModel: getCoreRowModel(),
        onPaginationChange: setPagination,
        getPaginationRowModel: getPaginationRowModel(),
        state: { pagination },
    })

    const { pageIndex, pageSize } = table.getState().pagination
    const totalRows = table.getFilteredRowModel().rows.length

    return (
        <>
        <div className="w-full not-last:mb-8 bg-white border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
                <Table className="leading-4">
                    <TableHeader>
                        {table.getHeaderGroups().map((headerGroup) => (
                            <TableRow key={headerGroup.id} className="bg-gray-50/50 hover:bg-gray-50 data-[state=selected]:bg-gray-50/50 text-xs uppercase tracking-wide">
                                {headerGroup.headers.map((header) => (
                                    <TableHead key={header.id} className="px-4 text-gray-500">
                                        {header.isPlaceholder
                                            ? null
                                            : flexRender(header.column.columnDef.header, header.getContext())
                                        }
                                    </TableHead>
                                ))}
                            </TableRow>
                        ))}
                    </TableHeader>
                    <TableBody>
                        {table.getRowModel().rows?.length ? (
                            table.getRowModel().rows.map((row) => (
                                <TableRow key={row.id} className="hover:bg-gray-50/50 data-[state=selected]:bg-gray-50/50">
                                    {row.getVisibleCells().map((cell) => (
                                        <TableCell key={cell.id} className="p-4 has-[button]:px-4 has-[button]:py-3">
                                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                        </TableCell>
                                    ))}
                                </TableRow>
                            ))
                        ) : (
                            <TableRow className="hover:bg-transparent data-[state=selected]:bg-transparent">
                                <TableCell colSpan={columns.length} className="h-24 text-center text-gray-500">
                                    No items found.
                                </TableCell>
                            </TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>
        </div>
        <DataTablePagination 
            table={table}
            totalRows={totalRows}
            pageIndex={pageIndex}
            firstRow={totalRows === 0 ? 0 : pageIndex * pageSize + 1}
            lastRow={Math.min((pageIndex + 1) * pageSize, totalRows)}
            pageCount={table.getPageCount()}
        />
        </>
    )
}
