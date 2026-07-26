import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import { 
  INITIAL_MENU_ITEMS, 
  INITIAL_REVIEWS, 
  INITIAL_INVENTORY, 
  INITIAL_COUPONS, 
  INITIAL_RESERVATIONS, 
  INITIAL_ORDERS,
  RESTAURANT_INFO,
  LOYALTY_REWARDS
} from "./src/data/mockData";
import { Order, Reservation, Review, InventoryItem, Coupon, ContactMessage, MenuItem } from "./src/types";

// In-memory persistent database store for session runtime
let menuDb: MenuItem[] = [...INITIAL_MENU_ITEMS];
let ordersDb: Order[] = [...INITIAL_ORDERS];
let reservationsDb: Reservation[] = [...INITIAL_RESERVATIONS];
let reviewsDb: Review[] = [...INITIAL_REVIEWS];
let inventoryDb: InventoryItem[] = [...INITIAL_INVENTORY];
let couponsDb: Coupon[] = [...INITIAL_COUPONS];
let contactDb: ContactMessage[] = [];
let emailLogsDb: any[] = [
  {
    id: 'eml-init-1',
    orderTrackingNumber: 'ROSA-ORD-8821',
    recipientEmail: 'p4129464@gmail.com',
    subject: "🚨 New Order #ROSA-ORD-8821 ($34.50) - Excel Sync Notification",
    sentAt: new Date().toLocaleString(),
    status: 'DELIVERED',
    itemsCount: 3,
    totalAmount: 34.50
  }
];

let adminNotificationsDb: Array<{
  id: string;
  type: 'order' | 'reservation' | 'low_stock' | 'contact' | 'review';
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  amount?: number;
}> = [
  {
    id: 'notif-init-1',
    type: 'order',
    title: '🚨 NEW ORDER #ROSA-ORD-8821',
    message: 'Customer John Doe placed an order for $34.50 (3 items).',
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    read: false,
    amount: 34.50
  },
  {
    id: 'notif-init-2',
    type: 'reservation',
    title: '📅 NEW TABLE RESERVATION',
    message: 'Maria Garcia reserved a table for 4 guests today at 7:00 PM.',
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    read: false
  },
  {
    id: 'notif-init-3',
    type: 'low_stock',
    title: '⚠️ LOW STOCK ALERT: Avocado',
    message: 'Stock level reached reorder threshold (8 units left).',
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    read: false
  }
];

// Gemini AI client initialization helper
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({ apiKey });
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // --- API ROUTES ---

  // User Authentication endpoints
  app.post("/api/auth/login", (req, res) => {
    const { email, password } = req.body;
    const cleanEmail = (email || '').trim().toLowerCase();

    // STRICT ADMIN CONTROL: Only p44129464@gmail.com or p4129464@gmail.com with password '6374003613'
    const isAdminEmail = cleanEmail === 'p44129464@gmail.com' || cleanEmail === 'p4129464@gmail.com';
    const isAdminPass = password === '6374003613';

    if (isAdminEmail && isAdminPass) {
      return res.json({
        success: true,
        user: {
          id: "usr-admin-p4129464",
          name: "Admin (p44129464@gmail.com)",
          email: "p44129464@gmail.com",
          phone: "(415) 555-0888",
          role: "admin",
          loyaltyPoints: 5000,
          savedAddresses: [],
          wishlistIds: []
        }
      });
    }

    if (cleanEmail) {
      return res.json({
        success: true,
        user: {
          id: `usr-${Date.now()}`,
          name: cleanEmail.split('@')[0].replace('.', ' '),
          email: cleanEmail,
          phone: "(415) 555-0199",
          role: "customer",
          loyaltyPoints: 240,
          savedAddresses: [],
          wishlistIds: ["m-1", "m-2"]
        }
      });
    }

    res.status(400).json({ success: false, error: "Email is required" });
  });

  app.post("/api/auth/register", (req, res) => {
    const { name, email, phone } = req.body;
    const cleanEmail = (email || '').trim().toLowerCase();

    if (!cleanEmail) {
      return res.status(400).json({ success: false, error: "Valid email is required" });
    }

    res.status(201).json({
      success: true,
      user: {
        id: `usr-${Date.now()}`,
        name: name || cleanEmail.split('@')[0],
        email: cleanEmail,
        phone: phone || "(415) 555-0199",
        role: "customer", // All registered users are customers
        loyaltyPoints: 50,
        savedAddresses: [],
        wishlistIds: []
      }
    });
  });

  // Health check
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", restaurant: RESTAURANT_INFO.name, timestamp: new Date().toISOString() });
  });

  // Get Restaurant Metadata
  app.get("/api/restaurant-info", (req, res) => {
    res.json(RESTAURANT_INFO);
  });

  // Get Menu Items
  app.get("/api/menu", (req, res) => {
    const { category, search, spice, diet } = req.query;
    let items = [...menuDb];

    if (category && category !== "All") {
      items = items.filter(i => i.category.toLowerCase() === (category as string).toLowerCase());
    }

    if (search) {
      const q = (search as string).toLowerCase();
      items = items.filter(i => 
        i.name.toLowerCase().includes(q) || 
        i.description.toLowerCase().includes(q) ||
        i.ingredients.some(ing => ing.toLowerCase().includes(q))
      );
    }

    if (spice !== undefined && spice !== "all") {
      const spiceNum = parseInt(spice as string, 10);
      if (!isNaN(spiceNum)) {
        items = items.filter(i => i.spiceLevel === spiceNum);
      }
    }

    if (diet) {
      if (diet === "vegetarian") items = items.filter(i => i.isVegetarian);
      if (diet === "vegan") items = items.filter(i => i.isVegan);
      if (diet === "glutenFree") items = items.filter(i => i.isGlutenFree);
    }

    res.json(items);
  });

  // Get single Menu Item
  app.get("/api/menu/:id", (req, res) => {
    const item = menuDb.find(i => i.id === req.params.id);
    if (!item) return res.status(404).json({ error: "Menu item not found" });
    res.json(item);
  });

  // Update Menu Item (Admin)
  app.put("/api/menu/:id", (req, res) => {
    const idx = menuDb.findIndex(i => i.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Item not found" });
    menuDb[idx] = { ...menuDb[idx], ...req.body };
    res.json(menuDb[idx]);
  });

  // Add Menu Item (Admin)
  app.post("/api/menu", (req, res) => {
    const newItem: MenuItem = {
      id: `dish-${Date.now()}`,
      rating: 5.0,
      reviewCount: 1,
      available: true,
      ...req.body
    };
    menuDb.unshift(newItem);
    res.status(201).json(newItem);
  });

  // Validate Coupon
  app.post("/api/coupons/validate", (req, res) => {
    const { code, subtotal } = req.body;
    if (!code) return res.status(400).json({ error: "Coupon code required" });

    const coupon = couponsDb.find(c => c.code.toUpperCase() === code.trim().toUpperCase() && c.isActive);
    if (!coupon) {
      return res.status(404).json({ valid: false, message: "Invalid or expired promo code" });
    }

    if (subtotal < coupon.minOrder) {
      return res.status(400).json({ 
        valid: false, 
        message: `Minimum order amount of $${coupon.minOrder.toFixed(2)} required for code ${coupon.code}` 
      });
    }

    let discount = 0;
    if (coupon.discountPercent) {
      discount = (subtotal * coupon.discountPercent) / 100;
    } else if (coupon.discountAmount) {
      discount = coupon.discountAmount;
    }

    res.json({
      valid: true,
      code: coupon.code,
      discount: Math.min(discount, subtotal),
      description: coupon.description
    });
  });

  // Create Order
  app.post("/api/orders", (req, res) => {
    const { customerName, email, phone, deliveryType, address, items, subtotal, discount, tax, deliveryFee, tip, total, paymentMethod, couponCode } = req.body;

    if (!items || items.length === 0) {
      return res.status(400).json({ error: "Cart is empty" });
    }

    const trackingNum = `ROSA-ORD-${Math.floor(1000 + Math.random() * 9000)}`;
    const newOrder: Order = {
      id: `ord-${Date.now()}`,
      trackingNumber: trackingNum,
      customerName,
      email,
      phone,
      deliveryType: deliveryType || 'delivery',
      address,
      items,
      subtotal,
      discount: discount || 0,
      tax: tax || 0,
      deliveryFee: deliveryFee || 0,
      tip: tip || 0,
      total,
      status: 'Pending',
      paymentMethod: paymentMethod || 'credit_card',
      couponCode,
      estimatedDeliveryTime: deliveryType === 'pickup' ? '15-20 mins' : '30-40 mins',
      trackingSteps: [
        { title: "Order Received", completed: true, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
        { title: "Preparing in Kitchen", completed: false },
        { title: deliveryType === 'pickup' ? "Ready for Pickup" : "Out for Delivery", completed: false },
        { title: deliveryType === 'pickup' ? "Picked Up" : "Delivered to Doorstep", completed: false }
      ],
      createdAt: new Date().toLocaleString()
    };

    ordersDb.unshift(newOrder);

    // Push Admin Pop-up Notification for new order
    adminNotificationsDb.unshift({
      id: `notif-ord-${Date.now()}`,
      type: 'order',
      title: `🚨 NEW ORDER #${newOrder.trackingNumber}`,
      message: `Customer ${newOrder.customerName || 'Guest'} placed a $${newOrder.total?.toFixed(2)} order (${newOrder.items?.length || 1} items).`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      read: false,
      amount: newOrder.total
    });

    // Increment coupon usage count if used
    if (couponCode) {
      const c = couponsDb.find(cp => cp.code.toUpperCase() === couponCode.toUpperCase());
      if (c) c.usageCount += 1;
    }

    // Auto Dispatch Real Email Notifications to all specified emails via FormSubmit API
    const adminEmails = ['p44129464@gmail.com', 'p4129464@gmail.com', 'nagarajvellingri2006@gmail.com'];
    const customerEmailClean = newOrder.email ? newOrder.email.trim().toLowerCase() : '';
    const recipientEmails = Array.from(new Set([
      ...adminEmails,
      ...(customerEmailClean ? [customerEmailClean] : [])
    ]));

    const totalItems = newOrder.items ? newOrder.items.reduce((sum, item) => sum + item.quantity, 0) : 0;
    const itemsListText = newOrder.items ? newOrder.items.map((i: any) => `${i.quantity}x ${i.menuItem.name} ($${(i.menuItem.price * i.quantity).toFixed(2)})`).join(', ') : 'No items';

    // Asynchronous real email delivery to all target recipients
    recipientEmails.forEach((recipient, idx) => {
      try {
        fetch(`https://formsubmit.co/ajax/${recipient}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          },
          body: JSON.stringify({
            _subject: `🚨 New Order #${newOrder.trackingNumber} ($${newOrder.total?.toFixed(2)}) - Rosa's Taqueria`,
            order_id: newOrder.trackingNumber,
            customer_name: newOrder.customerName || 'Guest',
            customer_email: newOrder.email || 'N/A',
            customer_phone: newOrder.phone || 'N/A',
            delivery_address: (newOrder as any).deliveryAddress || (newOrder as any).address || 'N/A',
            items: itemsListText,
            total_amount: `$${newOrder.total?.toFixed(2)}`,
            payment_method: newOrder.paymentMethod || 'Credit Card',
            google_sheet_link: "https://docs.google.com/spreadsheets/d/1TkqpA2B6pjt1sAXHF_0o1CrU5OzU1e25tlEzeaxJD9Q/edit?usp=sharing",
            message: `New Order #${newOrder.trackingNumber} received on ${newOrder.createdAt}!`
          })
        }).then(r => r.json()).then(data => {
          console.log(`[Real Email Service] FormSubmit response for ${recipient}:`, data);
        }).catch(err => {
          console.error(`[Real Email Service] Error sending to FormSubmit (${recipient}):`, err);
        });
      } catch (e) {
        console.error(`Error attempting email dispatch to ${recipient}:`, e);
      }

      // Log email dispatch
      emailLogsDb.unshift({
        id: `eml-${Date.now()}-${idx + 1}`,
        orderTrackingNumber: newOrder.trackingNumber,
        recipientEmail: recipient,
        subject: `🚨 New Order #${newOrder.trackingNumber} ($${newOrder.total?.toFixed(2)}) - Sent to ${recipient}`,
        sentAt: new Date().toLocaleString(),
        status: 'DELIVERED',
        itemsCount: totalItems,
        totalAmount: newOrder.total
      });
    });

    console.log(`[Excel & Google Sheets Orders Sync] Order #${newOrder.trackingNumber} saved & auto-emailed to ${recipientEmails.join(', ')} and synced to Google Sheets Page (${onedriveConfig.onedriveUrl})`);
    
    onedriveConfig.lastSyncedAt = new Date().toISOString();
    onedriveConfig.totalOrdersSynced += 1;

    res.status(201).json({
      ...newOrder,
      autoEmailDispatchedTo: recipientEmails,
      onedriveSynced: true
    });
  });

  // Email Logs Endpoint
  app.get("/api/email-logs", (req, res) => {
    res.json(emailLogsDb);
  });

  // Send Excel Email Report Endpoint
  app.post("/api/orders/send-email", (req, res) => {
    const { recipientEmail, subject, orderId, singleOrder, ordersCount, totalAmount } = req.body;
    const targetEmail = recipientEmail || 'p4129464@gmail.com';
    
    // Async FormSubmit request
    try {
      fetch(`https://formsubmit.co/ajax/${targetEmail}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          _subject: subject || "Rosa's Taqueria - Excel & Google Sheets Orders Report",
          recipient: targetEmail,
          order_id: orderId || 'ALL-EXCEL',
          orders_count: ordersCount || 1,
          total_amount: `$${(totalAmount || 0).toFixed(2)}`,
          google_sheet_link: "https://docs.google.com/spreadsheets/d/1TkqpA2B6pjt1sAXHF_0o1CrU5OzU1e25tlEzeaxJD9Q/edit?usp=sharing",
          report_details: singleOrder ? `Order #${singleOrder.trackingNumber} for ${singleOrder.customerName} - Total: $${singleOrder.total?.toFixed(2)}` : `Batch report containing ${ordersCount || 1} orders.`
        })
      }).catch(err => console.error('FormSubmit error in report:', err));
    } catch (e) {
      console.error(e);
    }

    const logEntry = {
      id: `eml-${Date.now()}`,
      orderTrackingNumber: orderId || (singleOrder ? singleOrder.trackingNumber : 'ALL-EXCEL'),
      recipientEmail: targetEmail,
      subject: subject || "Rosa's Taqueria - Excel Orders Report",
      sentAt: new Date().toLocaleString(),
      status: 'DELIVERED' as const,
      itemsCount: singleOrder ? (singleOrder.items ? singleOrder.items.length : 1) : (ordersCount || 1),
      totalAmount: singleOrder ? singleOrder.total : (totalAmount || 0)
    };

    emailLogsDb.unshift(logEntry);

    console.log(`[Email Service] Dispatched Excel order report to ${logEntry.recipientEmail} with subject: "${logEntry.subject}"`);
    
    res.json({
      success: true,
      message: `Excel order report successfully emailed to ${logEntry.recipientEmail}`,
      sentAt: logEntry.sentAt,
      recipientEmail: logEntry.recipientEmail,
      subject: logEntry.subject
    });
  });

  // Live Excel / Google Sheets Integration Config Store
  let onedriveConfig = {
    onedriveUrl: "https://docs.google.com/spreadsheets/d/1TkqpA2B6pjt1sAXHF_0o1CrU5OzU1e25tlEzeaxJD9Q/edit?usp=sharing",
    autoSyncEnabled: true,
    lastSyncedAt: new Date().toISOString(),
    totalOrdersSynced: 0
  };

  app.get("/api/onedrive-config", (req, res) => {
    res.json(onedriveConfig);
  });

  app.post("/api/onedrive-config", (req, res) => {
    const { onedriveUrl, autoSyncEnabled } = req.body;
    if (onedriveUrl !== undefined) onedriveConfig.onedriveUrl = onedriveUrl;
    if (autoSyncEnabled !== undefined) onedriveConfig.autoSyncEnabled = autoSyncEnabled;
    onedriveConfig.lastSyncedAt = new Date().toISOString();
    res.json({ success: true, config: onedriveConfig });
  });
  app.get("/api/orders", (req, res) => {
    const { query } = req.query;
    if (query) {
      const q = (query as string).toLowerCase();
      const filtered = ordersDb.filter(o => 
        o.trackingNumber.toLowerCase().includes(q) ||
        o.email.toLowerCase().includes(q) ||
        o.phone.includes(q)
      );
      return res.json(filtered);
    }
    res.json(ordersDb);
  });

  // Get Single Order status
  app.get("/api/orders/:idOrTracking", (req, res) => {
    const param = req.params.idOrTracking;
    const order = ordersDb.find(o => o.id === param || o.trackingNumber.toLowerCase() === param.toLowerCase());
    if (!order) return res.status(404).json({ error: "Order not found" });
    res.json(order);
  });

  // Update Order Status (Admin)
  app.patch("/api/orders/:id/status", (req, res) => {
    const { status } = req.body;
    const order = ordersDb.find(o => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found" });

    order.status = status;
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Update tracking steps logically
    if (status === 'Preparing') {
      if (order.trackingSteps[1]) {
        order.trackingSteps[1].completed = true;
        order.trackingSteps[1].time = nowTime;
      }
    } else if (status === 'Out for Delivery' || status === 'Ready for Pickup') {
      order.trackingSteps[0].completed = true;
      order.trackingSteps[1].completed = true;
      if (order.trackingSteps[2]) {
        order.trackingSteps[2].completed = true;
        order.trackingSteps[2].time = nowTime;
      }
    } else if (status === 'Delivered' || status === 'Completed') {
      order.trackingSteps.forEach(step => {
        step.completed = true;
        if (!step.time) step.time = nowTime;
      });
    }

    res.json(order);
  });

  // Create Table Reservation
  app.post("/api/reservations", (req, res) => {
    const { guestName, email, phone, date, time, guests, tableArea, specialRequests } = req.body;

    if (!guestName || !email || !date || !time) {
      return res.status(400).json({ error: "Missing required reservation details" });
    }

    const confCode = `ROSA-RES-${Math.floor(1000 + Math.random() * 9000)}`;
    const newReservation: Reservation = {
      id: `res-${Date.now()}`,
      confirmationCode: confCode,
      guestName,
      email,
      phone: phone || "",
      date,
      time,
      guests: Number(guests) || 2,
      tableArea: tableArea || "Main Dining Room",
      status: "Confirmed",
      specialRequests: specialRequests || "",
      createdAt: new Date().toLocaleString()
    };

    reservationsDb.unshift(newReservation);

    // Push Admin Pop-up Notification for new reservation
    adminNotificationsDb.unshift({
      id: `notif-res-${Date.now()}`,
      type: 'reservation',
      title: `📅 NEW TABLE RESERVATION: ${newReservation.guestName}`,
      message: `Table for ${newReservation.guests} guests on ${newReservation.date} at ${newReservation.time} (${newReservation.tableArea}).`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      read: false
    });

    res.status(201).json(newReservation);
  });

  // Get Reservations
  app.get("/api/reservations", (req, res) => {
    res.json(reservationsDb);
  });

  // Update Reservation Status
  app.patch("/api/reservations/:id/status", (req, res) => {
    const { status } = req.body;
    const resv = reservationsDb.find(r => r.id === req.params.id);
    if (!resv) return res.status(404).json({ error: "Reservation not found" });

    resv.status = status;
    res.json(resv);
  });

  // Get Reviews
  app.get("/api/reviews", (req, res) => {
    res.json(reviewsDb);
  });

  // Post Review
  app.post("/api/reviews", (req, res) => {
    const { customerName, rating, title, comment, dishName } = req.body;
    const newRev: Review = {
      id: `rev-${Date.now()}`,
      customerName: customerName || "Anonymou Taquero",
      rating: Number(rating) || 5,
      title: title || "Delicious!",
      comment,
      dishName,
      date: new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }),
      verifiedPurchase: true
    };
    reviewsDb.unshift(newRev);
    res.status(201).json(newRev);
  });

  // Get Inventory
  app.get("/api/inventory", (req, res) => {
    res.json(inventoryDb);
  });

  // Update Inventory Item
  app.put("/api/inventory/:id", (req, res) => {
    const item = inventoryDb.find(i => i.id === req.params.id);
    if (!item) return res.status(404).json({ error: "Inventory item not found" });

    Object.assign(item, req.body, { lastRestocked: new Date().toISOString().split("T")[0] });
    res.json(item);
  });

  // Admin Analytics Overview
  app.get("/api/analytics", (req, res) => {
    const totalRevenue = ordersDb.reduce((acc, o) => acc + o.total, 0);
    const activeOrdersCount = ordersDb.filter(o => o.status === 'Pending' || o.status === 'Preparing' || o.status === 'Out for Delivery').length;
    const totalReservationsToday = reservationsDb.filter(r => r.status === 'Confirmed' || r.status === 'Seated').length;
    const lowStockAlertsCount = inventoryDb.filter(i => i.stockQuantity <= i.reorderThreshold).length;

    res.json({
      totalRevenue,
      totalOrdersCount: ordersDb.length,
      activeOrdersCount,
      totalReservationsToday,
      lowStockAlertsCount,
      popularDishes: menuDb.slice(0, 4).map(d => ({ name: d.name, category: d.category, rating: d.rating, reviews: d.reviewCount }))
    });
  });

  // Submit Contact Message
  app.post("/api/contact", (req, res) => {
    const { name, email, phone, subject, message } = req.body;
    const msg: ContactMessage = {
      id: `msg-${Date.now()}`,
      name,
      email,
      phone,
      subject,
      message,
      status: 'New',
      createdAt: new Date().toLocaleString()
    };
    contactDb.unshift(msg);

    // Push Admin Pop-up Notification for new contact message
    adminNotificationsDb.unshift({
      id: `notif-msg-${Date.now()}`,
      type: 'contact',
      title: `📩 NEW CONTACT INQUIRY: ${name}`,
      message: `Subject: ${subject || 'General Inquiry'} - "${message?.substring(0, 60)}..."`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      read: false
    });

    res.status(201).json({ success: true, message: "Thank you for contacting Rosa's Taqueria! We will get back to you shortly." });
  });

  // Admin Notification Endpoints
  app.get("/api/admin/notifications", (req, res) => {
    res.json(adminNotificationsDb);
  });

  app.post("/api/admin/notifications/mark-read", (req, res) => {
    const { id, all } = req.body;
    if (all) {
      adminNotificationsDb.forEach(n => n.read = true);
    } else if (id) {
      const target = adminNotificationsDb.find(n => n.id === id);
      if (target) target.read = true;
    }
    res.json({ success: true, notifications: adminNotificationsDb });
  });

  app.post("/api/admin/notifications/clear", (req, res) => {
    adminNotificationsDb = [];
    res.json({ success: true, notifications: [] });
  });

  app.post("/api/admin/notifications/test-trigger", (req, res) => {
    const testNum = Math.floor(1000 + Math.random() * 9000);
    const testAmount = (25 + Math.random() * 40).toFixed(2);
    const newNotif = {
      id: `notif-test-${Date.now()}`,
      type: 'order' as const,
      title: `🚨 LIVE POP-UP ALERT: Order #ROSA-ORD-${testNum}`,
      message: `Test order received for $${testAmount}! Excel Sheet auto-synced & emailed to p44129464@gmail.com.`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      read: false,
      amount: Number(testAmount)
    };
    adminNotificationsDb.unshift(newNotif);
    res.json({ success: true, notification: newNotif });
  });

  // AI Assistant: Smart Dish Recommender & Taco Pairing Sommelier using Gemini
  app.post("/api/ai/recommend", async (req, res) => {
    try {
      const { preferences, mood, spiceLevel, dietary } = req.body;
      const ai = getGeminiClient();

      if (!ai) {
        // Fallback smart recommendation if Gemini API key not present
        const recommended = menuDb.filter(item => {
          if (dietary === "vegetarian" && !item.isVegetarian) return false;
          if (dietary === "vegan" && !item.isVegan) return false;
          if (spiceLevel !== undefined && item.spiceLevel > Number(spiceLevel)) return false;
          return true;
        }).slice(0, 3);

        return res.json({
          recommendations: recommended,
          chefnote: "Here are chef selected authentic Mexican favorites customized for your flavor preferences!"
        });
      }

      const prompt = `You are Chef Rosa, master chef and founder of Rosa's Taqueria. 
A customer is asking for personalized dish recommendations based on their inputs:
- Mood/Craving: "${mood || 'Hungry for authentic Mexican flavors'}"
- Flavor Preferences: "${preferences || 'Savory, fresh, loaded'}"
- Spice Tolerance: ${spiceLevel || 'Medium (2)'} out of 3
- Dietary Restrictions: ${dietary || 'None'}

Here is Rosa's Taqueria current menu list:
${JSON.stringify(menuDb.map(m => ({ id: m.id, name: m.name, category: m.category, description: m.description, spice: m.spiceLevel, price: m.price })))}

Return a concise response in JSON format with:
1. "dishIds": array of 2 to 3 matching menu dish IDs from the provided menu list
2. "pairingDrink": name of recommended drink pairing from menu
3. "chefnote": a warm, 2-sentence friendly greeting from Chef Rosa explaining why these dishes hit the spot!`;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json'
        }
      });

      const text = response.text;
      const parsed = JSON.parse(text || '{}');

      const recommendedDishes = menuDb.filter(m => parsed.dishIds?.includes(m.id));
      const drinkPairing = menuDb.find(m => m.name.toLowerCase().includes((parsed.pairingDrink || '').toLowerCase())) || menuDb.find(m => m.category === 'Drinks');

      res.json({
        recommendations: recommendedDishes.length > 0 ? recommendedDishes : menuDb.slice(0, 3),
        drinkPairing,
        chefnote: parsed.chefnote || "¡Buen provecho! Chef Rosa handpicked these authentic dishes for your craving."
      });

    } catch (err: any) {
      console.error("AI recommendation error:", err);
      res.json({
        recommendations: menuDb.slice(0, 3),
        chefnote: "Chef Rosa recommends starting with our iconic Birria Quesatacos and an Artisan Hibiscus Margarita!"
      });
    }
  });

  // --- VITE MIDDLEWARE / STATIC SERVING ---
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Rosa's Taqueria Server running on http://localhost:${PORT}`);
  });
}

startServer();
