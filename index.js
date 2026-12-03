import express from 'express';
import cors from 'cors'
import { MongoClient, ObjectId } from 'mongodb';
import 'dotenv/config'
import Stripe from 'stripe'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)
const app = express();
const port = process.env.Port || 5000;

app.use(express.json());
app.use(cors());

const client = new MongoClient(`mongodb://${process.env.DB_USER}:${process.env.DB_PASSWORD}@ac-ooox2b5-shard-00-00.wywzt4u.mongodb.net:27017,ac-ooox2b5-shard-00-01.wywzt4u.mongodb.net:27017,ac-ooox2b5-shard-00-02.wywzt4u.mongodb.net:27017/?ssl=true&replicaSet=atlas-hhmttl-shard-0&authSource=admin`);



export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

const connectedClient = await connectToMongoDB();
const database = connectedClient.db("bigbitedb");
const users = database.collection("user")
const sessions = database.collection("session")
const menu = database.collection("menu")
const orders = database.collection("orders")
const payments = database.collection("payments")

app.get('/', (req, res) => {
  res.send('Hello World!');
});

const verifyToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    res.status(401).send({ message: 'unauthorized' });
    return;
  }
  const token = authHeader.split(' ')[1];
  if (!token) {
    res.status(401).send({ message: 'unauthorized' });
    return;
  }
  const query = { token };
  const session = await sessions.findOne(query);
  if (!session) {
    res.status(401).send({ message: 'unauthorized' });
    return;
  }
  const userId = session.userId;
  const userQuery = { _id: new ObjectId(userId) };
  const user = await users.findOne(userQuery);
  if (!user) {
    res.status(401).send({ message: 'unauthorized' });
    return;
  }
  req.user = user;
  next();
}

const verifyCustomer = async(req, res, next) => {
  if(req.user.role !== 'customer'){
 res.status(403).send({message: 'Forbidden'});
 return;
  }
  next();
}

const verifyVendor = async(req, res, next) => {
  if(req.user.role !== 'vendor'){
 res.status(403).send({message: 'Forbidden'});
 return;
  }
  next();
}

const verifyAdmin = async(req, res, next) => {
  if(req.user.role !== 'admin'){
 res.status(403).send({message: 'Forbidden'});
 return;
  }
  next();
}

app.get("/users", async (req, res) => {
  try {
    const result = await users
      .find(
        {},
        {
          projection: {
            name: 1,
            email: 1,
            image: 1,
            role: 1,
            createdAt: 1,
            banned: 1,
          },
        }
      )
      .toArray();

    res.send(result);
  } catch (error) {
    res.status(500).send({
      message: "Failed to fetch users.",
    });
  }
});


app.get('/users/:id',verifyToken, async (req, res) => {
  const result = await users.findOne({
    _id: new ObjectId(req.params.id),
  });
  res.send(result);
})

app.get('/users/:id/premium', async (req, res) => {
  try {
    const id = req.params.id;
    const query = { _id: new ObjectId(id) };
    const result = await users.findOne(query, { projection: { subscriptionPlan: 1 } });
    if (!result) {
      return res.status(404).send({ message: "User not found" });
    }

    res.send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong" });
  }
})

app.patch("/users/:id", async (req, res) => {
  const { id } = req.params;
  const { name, image } = req.body;

  const result = await users.updateOne(
    { _id: new ObjectId(id) },
    {
      $set: { name, image },
    }
  );

  res.send(result);
});

app.post('/menu', verifyToken, verifyVendor, async (req, res) => {
    try {
      const menuItem = req.body;
      const { vendorId } = menuItem;

      // Find the vendor
      const vendor = await users.findOne({
        _id: new ObjectId(vendorId),
        role: "vendor",
      });

      if (!vendor) {
        return res.status(404).send({
          message: "Vendor not found",
        });
      }
      const subscriptionPlan = vendor.subscriptionPlan || "free";

      // Count existing menu items
      if (subscriptionPlan === "free") {
        const menuCount = await menu.countDocuments({
          vendorId: vendorId,
          status: { $in: ["pending", "approved"] },
        });

        if (menuCount >= 3) {
          return res.status(403).send({
            message: "Free plan allows only 3 menu items. Please upgrade to Premium.",
            upgradeRequired: true,
          });
        }
      }
      const result = await menu.insertOne(menuItem);
      res.send(result);
    } catch (error) {
      console.error(error);

      res.status(500).send({
        message: "Failed to create menu item",
      });
    }
  })

app.get("/menu/all",verifyToken, async (req, res) => {
  const result = await menu.find({}).toArray();
  res.send(result);
});

app.get("/menu", async (req, res) => {
  const { vendorId } = req.query;

  if (!vendorId) {
    return res.status(400).send({
      message: "Vendor ID is required.",
    });
  }

  const result = await menu
    .find({ vendorId })
    .toArray();

  res.send(result);
});

app.get('/menu/available', async (req, res) => {
  try {
    const menuItems = await menu.find({ status: "approved", isActive: true })
      .sort({ createdAt: -1 })
      .limit(6)
      .toArray();
    const itemsWithVendor = await Promise.all(
      menuItems.map(async (item) => {
        const vendor = await users.findOne(
          { _id: new ObjectId(item.vendorId) },
          {
            projection: {
              name: 1,
            },
          }
        );
        return {
          ...item,
          vendor: vendor
            ? {
              name: vendor.name,
            }
            : null,
        };
      })
    );
    res.send(itemsWithVendor);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to fetch menu items" });
  }
});

app.get("/menu/:id", async (req, res) => {
  const result = await menu.findOne({
    _id: new ObjectId(req.params.id),
  });

  res.send(result);
});

app.put("/menu/:id", async (req, res) => {
  const result = await menu.updateOne(
    {
      _id: new ObjectId(req.params.id),
    },
    {
      $set: req.body,
    }
  );

  res.send(result);
});

app.delete("/menu/:id", async (req, res) => {
  const result = await menu.deleteOne({
    _id: new ObjectId(req.params.id),
  });

  app.get("/menu/available", async (req, res) => {
    try {
      const result = await menu.find({}).toArray();

      res.send(result);
    } catch (error) {
      res.status(500).send({
        message: "Failed to fetch menu items.",
      });
    }
  });

  res.send(result);
});

app.post("/orders", verifyToken, verifyCustomer, async (req, res) => {
    const order = req.body;
    const result = await orders.insertOne(order)
    res.send(result);
  })


app.get("/orders", verifyToken, async (req, res) => {
  const { customerId, vendorId } = req.query;

  const query = {};

  if (customerId) {
    query.customerId = customerId;
  }

  if (vendorId) {

    if (!req.user || req.user.role !== "vendor") {
      return res.status(403).send({
        message: "Forbidden",
      });
    }

    if (vendorId !== req.user._id.toString()) {
      return res.status(403).send({
        message: "You can only access your own orders.",
      });
    }

    query.vendorId = vendorId;
  }

  if (!customerId && !vendorId) {
    return res.status(400).send({
      message: "Customer ID or Vendor ID is required.",
    });
  }

  const result = await orders
    .find(query)
    .sort({ requestDate: -1 })
    .toArray();

  res.send(result);
});


app.patch("/orders/:id/status", async (req, res) => {
  const { id } = req.params;
  const { status, vendorId } = req.body;

  if (!["accepted", "rejected"].includes(status)) {
    return res.status(400).send({
      message: "Invalid order status.",
    });
  }
  if (!vendorId) {
    return res.status(400).send({
      message: "Vendor ID is required.",
    });
  }
  const result = await orders.updateOne(
    {
      _id: new ObjectId(id),
      vendorId,
      status: "pending",
    },
    {
      $set: { status },
    }
  );
  if (result.modifiedCount === 0) {
    return res.status(400).send({
      message: "Order cannot be updated.",
    });
  }
  res.send({
    message: `Order ${status} successfully.`,
  });
});


app.patch("/orders/:id/cancel",verifyToken, verifyCustomer, async (req, res) => {
  const { id } = req.params;
  const result = await orders.updateOne(
    {
      _id: new ObjectId(id),
      status: { $in: ["pending", "accepted"] },
    },
    {
      $set: { status: "cancelled" },
    }
  );
  if (result.modifiedCount === 0) {
    return res.status(400).send({
      message: "Order cannot be cancelled",
    });
  }
  res.send({
    message: "Order cancelled successfully",
  });
});

app.get("/payments", async (req, res) => {
  try {
    const transactions = await payments
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    const userIds = transactions
      .filter((payment) => ObjectId.isValid(payment.userId))
      .map((payment) => new ObjectId(payment.userId));

    const vendors = await users
      .find(
        { _id: { $in: userIds } },
        { projection: { name: 1, email: 1 } }
      )
      .toArray();

    const vendorMap = {};

    vendors.forEach((vendor) => {
      vendorMap[vendor._id.toString()] = vendor;
    });

    const result = transactions.map((payment) => ({
      ...payment,
      vendor: vendorMap[payment.userId] || null,
    }));

    res.send(result);
  } catch (error) {
    console.error(error);
    res.status(500).send({
      message: "Failed to fetch transactions",
    });
  }
});

app.post("/payments/subscription-verify", async (req, res) => {
  const { sessionId } = req.body;
  if (!sessionId) {
    return res.send({ success: false, message: "Session ID is required" });
  }

  const {
    status,
    customer_details,
    payment_status,
    metadata,
    payment_intent,
  } = await stripe.checkout.sessions.retrieve(sessionId);

  if (status === 'complete' && payment_status === 'paid') {
    const sessionQuery = { sessionId };
    const existingPayment = await payments.findOne(sessionQuery);
    if (existingPayment) {
      return res.send({ success: false, message: 'Payment already verified' })
    }
    const payment = {
      sessionId,
      status,
      customer_details,
      payment_status,
      userId: metadata.userId,
      payment_intent,
    }
    const result = await payments.insertOne(payment);
    const query = { _id: new ObjectId(metadata.userId) };
    const updatedDoc = {
      $set: {
        subscriptionPlan: "premium",
      }
    }
    const updateResult = await users.updateOne(
      query,
      updatedDoc
    );
    res.send({ success: true, result, updateResult });
    return
  }
  res.send({ success: false, message: 'Payment verification failed' });
})

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});