import Image from 'next/image'
import { Milk, Package, ShoppingBasket, Store, Truck, Warehouse, Wheat } from 'lucide-react'

export function BrandLogo() {
  return (
    <span className="brand">
      <Image src="/jar.png" width={34} height={41} alt="" unoptimized />
      Dhanora
    </span>
  )
}

export function Storefront() {
  return (
    <Image className="shop" src="/kirana.webp" alt="" width={1440} height={555} loading="eager" unoptimized />
  )
}

const symbols: Record<string, typeof Store> = {
  'supplier-01': Wheat,
  'supplier-02': Milk,
  'supplier-03': ShoppingBasket,
  'supplier-04': Package,
  'supplier-05': Warehouse,
  'supplier-06': Truck
}

export function SupplierIcon({ id }: { id: string | null }) {
  const Symbol = (id && symbols[id]) || Store
  return (
    <span className="symbol">
      <Symbol />
    </span>
  )
}
