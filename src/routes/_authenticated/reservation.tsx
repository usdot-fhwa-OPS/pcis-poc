import { createFileRoute } from '@tanstack/react-router'
<<<<<<< HEAD:src/routes/_authenticated/reservation.tsx
import {TerminalBookingsTable,TerminalBookingsCompleted} from "../../components/terminal-bookings/terminal-bookings-table.tsx"
import {TransportationBookingsTableUpcoming,  TransportationBookingsTableCompleted,TransportationBookingsTableOngoing} from "../../components/transportation_bookings/transportation-bookings-table.tsx"
import {BcoBookingsTableUpcoming,  BcoBookingsTableCompleted,BcoBookingsTableOngoing} from "../../components/bco_bookings/bco-bookings-table.tsx"
=======
import {TerminalBookingsTable,TerminalBookingsCompleted} from "../components/terminal-bookings/terminal-bookings-table.tsx"
import { ReservationReviewQueue } from "../components/reservation-cargo/reservation-review-queue.tsx"
import {TransportationBookingsTableUpcoming,  TransportationBookingsTableCompleted,TransportationBookingsTableOngoing} from "../components/transportation_bookings/transportation-bookings-table.tsx"
import {BcoBookingsTableUpcoming,  BcoBookingsTableCompleted,BcoBookingsTableOngoing} from "../components/bco_bookings/bco-bookings-table.tsx"
>>>>>>> develop:src/routes/reservation.tsx

import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs.tsx"
import { toast } from "sonner"
import { fetchAuthSession, fetchUserAttributes } from 'aws-amplify/auth';
import { useEffect, useState } from "react";
import { useAuthenticator } from "@aws-amplify/ui-react";

//Three Imports needed for Amplify Data Queries and CRUD methods
import { SelectionSet } from 'aws-amplify/data';
<<<<<<< HEAD:src/routes/_authenticated/reservation.tsx
import type { Schema } from '../../../amplify/data/resource.ts';
import { getCargoBookingsAmount, listBcoCompleted, listBcoOngoing, listBcoUpcoming, listTermOpCompleted, listTermOpModifiedRequestedCargoUnits, listTermOpOngoing, listTermOpOnGoingCargoUnits, listTermOpRequestedCargoUnits, listTransOpCompleted, listTransOpUpcoming, saveCargoUnit } from '../../components/cargo/cargo-units-client.tsx'
import { getTerrminalCapacity } from '../../components/terminal-capacity/terminal-capacity-client.tsx'
import { onCargoCreate, onCargoUpdate } from '../../components/real-time-call.tsx'
import { requireRouteAccess } from "../../lib/auth";
=======
import type { Schema } from '../../amplify/data/resource';
import { getCargoBookingsAmount, listBcoCompleted, listBcoOngoing, listBcoUpcoming, listTermOpCompleted, listTermOpModifiedRequestedCargoUnits, listTermOpOngoing, listTermOpOnGoingCargoUnits, listTransOpCompleted, listTransOpUpcoming, saveCargoUnit } from '../components/cargo/cargo-units-client.tsx'
import { getTerrminalCapacity } from '../components/terminal-capacity/terminal-capacity-client.tsx'
import { onCargoCreate, onCargoUpdate } from '../components/real-time-call.tsx'
>>>>>>> develop:src/routes/reservation.tsx


export const Route = createFileRoute('/_authenticated/reservation')({
  beforeLoad: requireRouteAccess('/reservation'),
  component: RouteComponent,
})

//Define the selection of data that will be used for the table
const selectionSetTransOpUpcomingBookings = ['vesselID', 'cargoUnitID', 'origin', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail', 'assignmentDate', 'reservationStatus','flag'] as const; 
//Create a type based on your selectionSet that will be later used for the columns.tsx file of the able
export type TransOpUpcomingBookings = SelectionSet<Schema['Container']['type'], typeof selectionSetTransOpUpcomingBookings>

const selectionSetTransOpOngoingBookings = ['vesselID', 'cargoUnitID', 'origin', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail', 'reservationDate', 'reservationTime', 'reservationStatus', 'twicEscortRequired', 'flag', 'containerStatus'] as const; 
export type TransOpOngoingBookings = SelectionSet<Schema['Container']['type'], typeof selectionSetTransOpOngoingBookings>

const selectionSetTerminalOPUpcoming = ['vesselID', 'cargoUnitID', 'origin', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail','reservationDate','reservationTime','reservationStatus', 'flag'] as const; 

const selectionSetTerminalOpModified = ['vesselID', 'cargoUnitID', 'origin', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail','reservationDate','reservationTime', 'reservationStatus', 'modifiedReservationDate', 'modifiedReservationTime'] as const; 

export type TerminalOpModifiedBookings = SelectionSet<Schema['Container']['type'], typeof selectionSetTerminalOpModified>
//Define the selection of data that will be used for the table
const selectionSetBCOUpcomingBookings = ['vesselID', 'cargoUnitID', 'origin', 'destination', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail', 'containerStatus','arrivalDate', 'flag'] as const; 
//Create a type based on your selectionSet that will be later used for the columns.tsx file of the able

const selectionSetTerminalOPOngoing = ['vesselID', 'cargoUnitID', 'origin', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail','reservationDate','reservationTime','reservationStatus', 'twicEscortRequired', 'flag'] as const; 
export type BCOUpcomingBookings = SelectionSet<Schema['Container']['type'], typeof selectionSetBCOUpcomingBookings>

//Create a type based on your selectionSet that will be later used for the columns.tsx file of the able
export type TerminalOPUpcomingBookings= SelectionSet<Schema['Container']['type'], typeof selectionSetTerminalOPUpcoming>

export type TerminalOPOngoingBookings= SelectionSet<Schema['Container']['type'], typeof selectionSetTerminalOPOngoing >
 
const selectionSetBCOOngoing = ['vesselID', 'cargoUnitID', 'origin','destination', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail','reservationDate','resApprovalDate','reservationStatus', 'resPickupDate','flag', 'updatedAt'] as const; 

export type BCOOngoingBooking= SelectionSet<Schema['Container']['type'], typeof selectionSetBCOOngoing>

const selectionSetBCOCompleted = ['vesselID', 'cargoUnitID', 'origin', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail','reservationDate','resApprovalDate','reservationStatus','destination', 'resPickupDate','flag'] as const; 

export type BCOCompletedBooking= SelectionSet<Schema['Container']['type'], typeof selectionSetBCOCompleted>

//Define the selection of data that will be used for the table
const selectionSetTransportation_CompletedData = [ 
  'vesselID',
  'cargoUnitID', 
  'origin',
  'bcoName',
  'bcoEmail',
  'transopName',
  'transopEmail',
  'reservationDate',
  'resApprovalDate',
  'reservationStatus',
  'resPickupDate',
  'reservationTime',
  'twicEscortRequired'
] as const;

//Define the selection of data that will be used for the table
const selectionSetTerminal_CompletedData = [ 
  'vesselID',
  'cargoUnitID',  
  'origin',
  'bcoName',
  'bcoEmail',
  'transopName',
  'transopEmail',
  'reservationDate',
  'resApprovalDate',
  'reservationStatus',
  'resPickupDate',
  'reservationTime',
  'twicEscortRequired'
] as const;

//Create a type based on your selectionSet that will be later used for the columns.tsx file of the able
export type TransOperatorCompletedBookings = SelectionSet<Schema['Container']['type'], typeof selectionSetTransportation_CompletedData>;

//Create a type based on your selectionSet that will be later used for the terminal-bookings/columns.tsx file of the able
export type TermOperatorCompletedBookings = SelectionSet<Schema['Container']['type'], typeof selectionSetTerminal_CompletedData>;

function RouteComponent() {
  const { user } = useAuthenticator();

  const [userAttributes, setUserAttributes] = useState<{ role: string; email: string }>({
    role: '',
    email: '',
  });

  useEffect(() => {
    async function getUserAttributes() {
      if (user) {
        try {
          const attributes = await fetchUserAttributes();
          const roleAttribute = attributes['custom:role'] ?? 'No role assigned';
          setUserAttributes({
            role: roleAttribute,
            email: attributes.email ?? 'No email found',
          });
        } catch (error) {
          console.error('Error fetching user attributes', error);
        }
      }
    }
    getUserAttributes();
  }, [user]);

  async function fetchTransportationCoordinators() {
    try {
      const session = await fetchAuthSession();
      const response = await fetch("https://xlj2x9eurh.execute-api.us-east-1.amazonaws.com/dev/", {
        method: 'GET',
        headers: {
          "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
          "Content-Type": "application/json",
          "Accept": "*/*"
        }
      });
      const result = await response.json();
      return result
    } catch (error) {

    }
  }

    async function getTerminalCapacity() { 
      try {
        const limit = await getTerrminalCapacity('c5067f68-07dd-45a4-9000-893708bdbd4f')
        
        if (limit) {
          return limit.capacity; 
        }
      } catch (error) {
        console.error('Error fetching booking limit', error);
      }
  }

  async function getBookingsAmount(reservationDate: string) {
    try {
      const count  = await getCargoBookingsAmount(reservationDate);
      return count;
    } catch (error) {
      console.error('Error fetching bookings', error);
    }
  }

  const [refresh, setRefresh] = useState(0);
  
    // Subscribe to updates and trigger refresh.
    useEffect(() => {
      const updateSubscription =  onCargoUpdate.subscribe({  
        next: () => {
          // Increment the refresh counter to trigger re-running the observeQuery.
          setRefresh((prev) => prev + 1);
        },
        error: (error:any) => console.warn(error),
      });
      return () => updateSubscription.unsubscribe();
    }, []);

    useEffect(() => {
      const createSubscription = onCargoCreate.subscribe({
        next: () => {
          // Increment the refresh counter to trigger re-running the observeQuery.
          setRefresh((prev) => prev + 1);
          console.log("CREATED")
        },
        error: (error) => console.warn(error),
      });
      return () => createSubscription.unsubscribe();
    }, []);
    

  // State for Transportation Operator Completed bookings
  const [Transportation_CompletedData, setTransportation_CompletedData] = useState<TransOperatorCompletedBookings[]>([]);
  
  
  async function fetchTransOperatorCBookingsContainers() {
    if (((userAttributes.role === 'Trucking Operator') 
          || (userAttributes.role === 'Rail Operator')
          || (userAttributes.role === 'Third Party Logistics Provider')) && userAttributes.email) {
      try {
        const cargo  = await listTransOpCompleted(userAttributes.email);
        setTransportation_CompletedData(cargo);
      } catch (error) {
        console.error('Error fetching completed bookings:', error);
      }
    }
  }

  // Fetch containers on initial mount and when role/email changes
  useEffect(() => {
    if (userAttributes.email) {
      fetchTransOperatorCBookingsContainers();
    }
  }, [userAttributes.role, userAttributes.email, refresh]);  // Updates when email changes
  

  // State for Terminal Operator Completed bookings
  const [Terminal_CompletedData, setTerminal_CompletedData] = useState<TermOperatorCompletedBookings[]>([]);
  
  async function fetchTermOperatorCBookingsContainers() {
    if (userAttributes.role === 'Terminal Operator') {
      try {
        const cargo  = await listTermOpCompleted()
        setTerminal_CompletedData(cargo);
      } catch (error) {
        console.error('Error fetching completed bookings:', error);
      }
    }
  }

  // Fetch containers on initial mount and when role changes
  useEffect(() => {
    if (userAttributes.role) {
      fetchTermOperatorCBookingsContainers();
    }
  }, [userAttributes.role, refresh]);

  // State for BCO upcoming bookings
   const [bcoUpcomingBookings, setBcoUpcomingBookings] = useState<BCOUpcomingBookings[]>([]);
  
   // Move fetchContainers outside of useEffect so it can be reused
   async function fetchContainers() {
    if (userAttributes.role === 'Beneficiary Cargo Owner') {
      try {
        const cargo  = await listBcoUpcoming(userAttributes.email);
        setBcoUpcomingBookings(cargo);
      } catch (error) {
        console.error('Error fetching containers:', error);
      }
    }
  }



  //fetch complted BCOBokkings

  const [bcocompletedBookings, setBcoCompletedBookings] = useState<BCOCompletedBooking[]>([]);

  // Move fetchContainers outside of useEffect so it can be reused
  async function fetch_bco_completed() {
       
          try{
          const cargo = await listBcoCompleted(userAttributes.email);
          setBcoCompletedBookings(cargo);
        }
        catch(error )
        {console.error('Error fetching BCO Completed:', error);
    
        }
        
      
        //Fetch the data on the first render
    
      }


  // Fetch containers on initial mount and when role/email changes
  useEffect(() => {
    fetchContainers();
    fetch_bco_completed();
  }, [userAttributes.role, refresh]);

  const [transOpUpcomingBookings, setTransOpUpcomingBookings] = useState<TransOpUpcomingBookings[]>([]);

  async function fetchTransOpUpcoming() {
    if ((userAttributes.role === 'Trucking Operator') 
          || (userAttributes.role === 'Rail Operator')
          || (userAttributes.role === 'Third Party Logistics Provider')) {
      try {
        const cargo  = await listTransOpUpcoming(userAttributes.email);
        setTransOpUpcomingBookings(cargo);
      } catch (error) {
        console.error('Error fetching containers:', error);
      }
    }
  }
  useEffect(() => {
    fetchTransOpUpcoming();
  }, [userAttributes.role, refresh]);

  const [transOpOngoingBookings, setTransOpOngoingBookings] = useState<TransOpOngoingBookings[]>([]);

  async function fetchTransOpOngoing() {
    if ((userAttributes.role === 'Trucking Operator') 
          || (userAttributes.role === 'Rail Operator')
          || (userAttributes.role === 'Third Party Logistics Provider')) {
      try {
        const  cargo  = await listTermOpOngoing(userAttributes.email);
        setTransOpOngoingBookings(cargo);
      } catch (error) {
        console.error('Error fetching containers:', error);
      }
    }
  }
  useEffect(() => {
    fetchTransOpOngoing();
  }, [userAttributes.role, refresh]);


  async function assignTransOp(cargoUnitID: string, newName: string, newEmail: string, reservationStatus: string): Promise<boolean> { 
    if (!navigator.onLine) {
      console.error("No internet connection. Update not submitted. Please check your connection and try again.");
      toast.error("No internet connection. Update not submitted. Please check your connection and try again.");
      return false; // Explicitly return false when offline
    }
  
    try {
      const assignTransportationOp  = await saveCargoUnit({
        cargoUnitID: cargoUnitID,  
        transopName: newName,
        transopEmail: newEmail,
        reservationStatus: reservationStatus,
        assignmentDate: new Date().toLocaleDateString('en-US'),
        isTransportationNotify: true,
        isBCONotify: false,
        isTerminalNotify: false,
      });
  
      console.log("Updated container status:", assignTransportationOp);
      toast.success("Transportation Coordinator assigned successfully");
  
      // Refetch data to reflect changes
      await fetchContainers();
  
      return true;
    } catch (error) {
      console.error("Error updating container status:", error);
      toast.error("Error assigning Transportation Coordinator. Please try again.");
      return false; // Explicitly return false when the update fails
    }
  }
  

  // The Requested tab now uses ReservationReviewQueue (new Reservations tables).

  const [terminalOpModifiedBookings, setTerminalOpModifiedBookings] = useState<TerminalOpModifiedBookings[]>([])

  const fetchTerminalOperatorModified = async() => {
    const cargo  =  await listTermOpModifiedRequestedCargoUnits()
  setTerminalOpModifiedBookings(cargo);
}


  //Fetch Ongoing Terminal Operator data
    //Fetch the data from the database
    const [terminalopBookingongoing, set_terminal_ongoing] = useState<TerminalOPOngoingBookings[]>([])
    const fetchterminal_operator_ongoing = async () => {
      //Query the data from the database with selection set and auth mode (always apiKey)
      const cargo  = await listTermOpOnGoingCargoUnits();
      set_terminal_ongoing(cargo);
    }
  
    //Fetch the data on the first render
    useEffect(() => {
      fetchterminal_operator_ongoing();
    }, [refresh])
    
    async function  markBookingLate(id: string, status: string){  
      try {

          const updatedContainerStatus = await saveCargoUnit({
            cargoUnitID: id,   
            reservationStatus: status,
            isTransportationNotify: true,
            isBCONotify: true,
            isTerminalNotify: false,

          });
          console.log("Marked Booking status Late for Pick Up:", updatedContainerStatus);
          await fetchterminal_operator_ongoing();
          return true; 
        } 
       catch (error) {
        console.error("Error Marking Booking Status as Late:", error);
        return false;
      }
    }
    
//Update Transporation Operator Booking

    async function updateTransOpBooking(
      id: string,
      status: string,
      reservationDate?: string,
      reservationTime?: string
    ): Promise<boolean> {
      if (!navigator.onLine) {
        console.error("No internet connection. Update not submitted. Please check your connection and try again.");
        toast.error("No internet connection. Update not submitted. Please check your connection and try again.");
        return false; // Explicitly return false when offline
      }
      try {
        let updatePayload = { cargoUnitID: id, reservationStatus: status, isTransportationNotify: false, isBCONotify: false, isTerminalNotify: false }; 
    
        if (status === "unassigned") {
          Object.assign(updatePayload, {
            transopName: "",
            transopEmail: "",
            isTransportationNotify: false,
            isBCONotify: true,
            isTerminalNotify: false,
          });
        } else if (status === "Pending Reservation Approval") {
          Object.assign(updatePayload, {
            reservationDate,
            reservationTime,
            isTerminalNotify: true,
            isBCONotify: true,
            isTransportationNotify: false,
          });
        } else if (status === "Picked Up") {
          Object.assign(updatePayload, {
            resPickupDate: reservationDate,
            isTransportationNotify: false,
            isBCONotify:false,
            isTerminalNotify: false
          });
        } else if (status === "Pickup Modification Requested") {
          Object.assign(updatePayload, {
            modifiedReservationDate: reservationDate,
            modifiedReservationTime: reservationTime,
            isTerminalNotify: true,
            isBCONotify: true,
            isTransportationNotify: false,
          });
        }
        
        const updatedContainerStatus = await saveCargoUnit(updatePayload);
        console.log("Updated container status:", updatedContainerStatus);
        toast.success("Container status updated successfully");
    
        // Refresh data after successful update
        await fetchTransOpUpcoming();
        await fetchTransOpOngoing();
        
        return true; // Update succeeded
      } catch (error) {
        console.error("Error updating container:", error);
        toast.error("Error submitting modification");
        return false; // Update failed
      }
    }

//Update Terminal Operator Booking

async function updateBooking(id: string, status: string, reservationDate?: string, reservationTime?: string, twicEscortRequired?: boolean): Promise<boolean> {
  if (!navigator.onLine) {
    console.error("No internet connection. Update not submitted. Please check your connection and try again.");
    toast.error("No internet connection. Update not submitted. Please check your connection and try again.");
    return false; // Explicitly return false when offline
  }

  try {
    let updatePayload: any = { cargoUnitID: id, reservationStatus: status, twicEscortRequired: twicEscortRequired };

    if (status === "unassigned") {
      Object.assign(updatePayload, {
        transopName: "",
        transopEmail: "",
        assignmentDate: "",
        reservationDate: "",
        reservationTime: "",
        resApprovalDate: "",
        resLatestUpdateDate: "",
        modifiedReservationDate: "",
        modifiedReservationTime:"",
        isTerminalNotify: false,
        isTransportationNotify: true,
        isBCONotify: true,
      });
    } else if (reservationDate) {
      Object.assign(updatePayload, {
        resApprovalDate: new Date().toLocaleDateString("en-US"),
        reservationDate,
        reservationTime,
        modifiedReservationDate: "",
        modifiedReservationTime: "",
        isTerminalNotify: false,
        isBCONotify: true,
        isTransportationNotify: true,
      });
    } else {
      //Approving a Booking -> Pending Pick Up
      Object.assign(updatePayload, {
        resApprovalDate: new Date().toLocaleDateString("en-US"),
        twicEscortRequired,
        isTerminalNotify: false,
        isBCONotify: true,
        isTransportationNotify: true,
      });
    }

    const updatedContainerStatus  = await saveCargoUnit(updatePayload);
    
    console.log("Updated booking status:", updatedContainerStatus);
    toast.success("Booking status updated successfully");

    // Refresh relevant data after successful update
    await fetchTerminalOperatorModified();
    await fetchterminal_operator_ongoing();

    return true;
  } catch (error) {
    console.error("Error updating booking status:", error);
    toast.error("Error updating booking status. Please try again.");
    return false; // Explicitly return false when the update fails
  }
}

const [BCOOngoingData, setBCOOngoingBookings] = useState<BCOOngoingBooking[]>([]);

// Move fetchContainers outside of useEffect so it can be reused
async function fetch_bco_ongoing() {
 
    try{
    const cargo = await listBcoOngoing(userAttributes.email);
    setBCOOngoingBookings(cargo);
  }
  catch(error )
  {console.error('Error fetching BCO OnGoing', error);

  }
  

  //Fetch the data on the first render

}

useEffect(() => {
  fetchContainers();
  //fetch_bco_completed();
  fetch_bco_ongoing();
  fetchTerminalOperatorModified();
}, [userAttributes.role, refresh]);



  if (!userAttributes.role) {
    return (
      <div className="w-full px-6 py-6 md:px-10 md:py-8">
        <h1 className="text-2xl font-bold text-gray-900">Cargo Reservations</h1>
      </div>
    )
  }

  if (userAttributes.role === "Terminal Operator") {
    return (
      <div className="w-full px-6 py-6 md:px-10 md:py-8">
        <h1 className="mb-6 text-2xl leading-none font-semibold text-gray-900">Cargo Reservations</h1>
        <Tabs defaultValue="requested">
          <TabsList className="flex flex-wrap items-stretch justify-normal gap-x-6 gap-y-2 w-full h-auto min-h-[1.875rem] sm:h-[1.875rem] mb-4 p-0 bg-transparent border-b border-gray-200">
            <TabsTrigger value="requested" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Requested</TabsTrigger>
            <TabsTrigger value="modification" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Modification Requested</TabsTrigger>
            <TabsTrigger value="ongoing" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Ongoing</TabsTrigger>
            <TabsTrigger value="completed" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Completed</TabsTrigger>
          </TabsList>
          <TabsContent value="requested">
            <ReservationReviewQueue refreshKey={refresh} />
          </TabsContent>
          <TabsContent value="modification">
            <TerminalBookingsTable data={terminalOpModifiedBookings} status="Modified" meta={{updateBooking}} />
          </TabsContent>
          <TabsContent value="ongoing">
            <TerminalBookingsTable data={terminalopBookingongoing} status="Ongoing" meta={{updateBooking, markBookingLate}} />
          </TabsContent>
          <TabsContent value="completed">
            < TerminalBookingsCompleted data={Terminal_CompletedData} status="Completed" meta={{updateBooking}}/>
          </TabsContent>
        </Tabs>
      </div>
    )
  }

  if((userAttributes.role === 'Trucking Operator') 
          || (userAttributes.role === 'Rail Operator')
          || (userAttributes.role === 'Third Party Logistics Provider')){
    return (
      <div className="w-full px-6 py-6 md:px-10 md:py-8">
        <h1 className="mb-6 text-2xl leading-none font-semibold text-gray-900">Cargo Reservations</h1>
        <Tabs defaultValue="upcoming">
          <TabsList className="flex flex-wrap items-stretch justify-normal gap-x-6 gap-y-2 w-full h-auto min-h-[1.875rem] sm:h-[1.875rem] mb-4 p-0 bg-transparent border-b border-gray-200">
            <TabsTrigger value="upcoming" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Upcoming</TabsTrigger>
            <TabsTrigger value="ongoing" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Ongoing</TabsTrigger>
            <TabsTrigger value="completed" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Completed</TabsTrigger>
          </TabsList>
          <TabsContent value="upcoming">
            <TransportationBookingsTableUpcoming
              data={transOpUpcomingBookings}     
              status="Upcoming"
                meta={{updateTransOpBooking}}
              />
          </TabsContent>
          <TabsContent value="ongoing">
              <TransportationBookingsTableOngoing
                data={transOpOngoingBookings}
                status="Ongoing"
                meta={{updateTransOpBooking, getTerminalCapacity, getBookingsAmount, refreshBookings: async () => { await fetchTransOpUpcoming(); await fetchTransOpOngoing(); }}} 
              />
          </TabsContent>
          <TabsContent value="completed">
            <TransportationBookingsTableCompleted
                data={ Transportation_CompletedData}
                status='completed'
                meta={null}
              />
          </TabsContent>
        </Tabs>
      </div>
    )
  }

  // Default return for General Role or Unknown Role
  if (userAttributes.role==="Beneficiary Cargo Owner")
  {
    return (
      <div className="w-full px-6 py-6 md:px-10 md:py-8">
        <h1 className="mb-6 text-2xl leading-none font-semibold text-gray-900">Cargo Reservations</h1>
        <Tabs defaultValue="upcoming">
          <TabsList className="flex flex-wrap items-stretch justify-normal gap-x-6 gap-y-2 w-full h-auto min-h-[1.875rem] sm:h-[1.875rem] mb-4 p-0 bg-transparent border-b border-gray-200">
            <TabsTrigger value="upcoming" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Upcoming</TabsTrigger>
            <TabsTrigger value="ongoing" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Ongoing</TabsTrigger>
            <TabsTrigger value="completed" className="data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none">Completed</TabsTrigger>
          </TabsList>
          <TabsContent value="upcoming">
            <BcoBookingsTableUpcoming
              data={bcoUpcomingBookings}
              status="Upcoming"
              meta={{ assignTransOp, fetchTransportationCoordinators }}
            />
          </TabsContent>
          <TabsContent value="ongoing">
            <BcoBookingsTableOngoing
              data={ BCOOngoingData}
              meta={null}
              status="Ongoing"
            />
          </TabsContent>
          <TabsContent value="completed">
            <BcoBookingsTableCompleted
                data={bcocompletedBookings}
                meta={null}
                status='completed'
              />
          </TabsContent>
        </Tabs>
      </div>
    )
  }
}
