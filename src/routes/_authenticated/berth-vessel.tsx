import { createFileRoute } from '@tanstack/react-router'
import { useContext, useEffect, useState } from 'react'


import { useAppDispatch, useAppSelector } from '../../hooks';
import { populate } from '../../components/berth-requests/berth-request-state';
import { berthConfigList, berthRequestListForVesselAgent, deleteBerthRequest } from '../../components/berth-requests/berth-request-client';
import { getBerthConfigList, populate as populateBerthConfig } from '../../components/berth-requests/berth-config-state';
import { BerthRequestComponent } from './berth-requests';
import { BerthRequestDomain } from '../../components/berth-requests/berth-request-domain';
import { VesselAgentBerthRequestsTable } from '../../components/berth-requests/vessel-agent-table/berth-request-vessel-agent-table';
import { BerthConfigDomain } from '../../components/berth-requests/berth-config-domain';
import { UserContext } from '../../AppContext';
import { requireRouteAccess } from "../../lib/auth";

export const Route = createFileRoute('/_authenticated/berth-vessel')({
  beforeLoad: requireRouteAccess('/berth-vessel'),
  component: RouteComponent,
})



function RouteComponent() {
  const [data, setData] = useState<BerthRequestDomain[]>([])
  const brConfigList: BerthConfigDomain[] = useAppSelector(getBerthConfigList);
  const [loading, setLoading] = useState(false)

  const dispatch = useAppDispatch()
  const userContext = useContext(UserContext);

  const fetchBerthRequests = async (): Promise<BerthRequestDomain[]> => {
    const brList = userContext.email ? await berthRequestListForVesselAgent(userContext.email) : [];
    return brList;
  }

  const fetchData = async () => {
    const result = await fetchBerthRequests()
    setData(result)
    dispatch(populate(result));
    dispatch(populateBerthConfig(await berthConfigList()))
    setLoading(false)
  }

  const delBerthRequest = async (requestId: string) => {
    await deleteBerthRequest(requestId);
    fetchData();
  }

  useEffect(() => {
    if (!userContext.email) return
    setLoading(true)
    fetchData()
  }, [userContext.email])

  return (
    <div className="w-full px-6 py-6 md:pt-6 md:px-10 md:pb-8">
      <BerthRequestComponent />
      {loading
        ? <div className="flex items-center justify-center h-64 text-gray-500">Loading reservations…</div>
        : <VesselAgentBerthRequestsTable data={data} meta={{brConfigList, deleteBerthRequest: delBerthRequest}} />
      }
    </div>
  )
}
