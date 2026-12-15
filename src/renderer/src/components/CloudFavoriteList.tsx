import { useMemo } from 'react'
import { SidebarList } from '@/components/SidebarList'
import type { CloudFavorite } from '@/lib/cloud'

interface CloudFavoriteListProps {
  favorites: CloudFavorite[]
  activeFid: number | null
  loading?: boolean
  onSelect: (fid: number) => void
}

/** 云端收藏夹列表：与本地列表共用 SidebarList 的 34px 药丸行。 */
export function CloudFavoriteList({ favorites, activeFid, loading = false, onSelect }: CloudFavoriteListProps) {
  const recognized = useMemo(() => favorites.filter((favorite) => favorite.recognized).length, [favorites])

  return (
    <SidebarList
      ariaLabel="云端收藏夹"
      label={<>重点夹 · {loading ? '…' : recognized}</>}
      loading={loading}
      items={favorites.map((favorite) => ({
        key: String(favorite.fid),
        name: favorite.title,
        count: favorite.mediaCount,
        onSelect: () => onSelect(favorite.fid)
      }))}
      activeKey={activeFid === null ? null : String(activeFid)}
    />
  )
}
