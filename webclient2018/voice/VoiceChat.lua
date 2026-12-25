local ContentProvider = game:GetService("ContentProvider")
local CoreGui = game:GetService("CoreGui")
local GuiService = game:GetService("GuiService")
local HttpService = game:GetService("HttpService")
local NotificationService = game:GetService("NotificationService")
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local StarterGui = game:GetService("StarterGui")
local RobloxGui = script.Parent

game:GetService("ScriptContext"):AddCoreScriptLocal("CoreScripts/HealthScript", RobloxGui)

local NAMESPACE = "VoiceChat"
local NOTIFICATION_TYPE = 2021
local TIMEOUT = 1
local POSITION_INTERVAL = 0.1
local MENU_INTERVAL = 0.15

local VOICE_STATE = {
	INACTIVE = "Inactive",
	TALKING = "Talking",
	CONNECTING = "Connecting",
	MUTED = "Muted",
	LOCAL_MUTED = "LOCAL_MUTED",
	ERROR = "Error",
	HIDDEN = "Hidden",
}

local MuteStatusIcons = {
	MicOn = "rbxasset://textures/ui/Settings/Players/Unmute@2x.png",
	MicOff = "rbxasset://textures/ui/Settings/Players/Muted@2x.png",
	MicDisabled = "rbxasset://textures/ui/Settings/Players/Blocked@2x.png",
	Loading = "rbxasset://textures/ui/Settings/Players/Unmuted-White@2x.png",
}

local PROMPTS = {
	NotAudible = { "Voice Chat Not Audible", "Game volume is set to '0' in settings. Please increase volume to hear voice." },
	Permission = { "Voice Chat Unavailable", "Go to your settings to allow Ryzon to use the microphone." },
	Unsupported = { "Voice Chat Unavailable", "This browser can't use voice chat. Please update it or use another one." },
	Retry = { "Voice Chat Unavailable", "Please try leaving and rejoining." },
}

local BACKGROUND_COLOR = Color3.fromRGB(250, 250, 250)
local BACKGROUND_TRANSPARENCY = 0.1
local PADDING = 8
local INSERT_SIZE = 28
local MINIMIZE_DISTANCE = 40
local MAX_DISTANCE = 100
local OFFSET_EPSILON = 0.5
local TOPBAR_THICKNESS = 36
local TOPBAR_ITEM_WIDTH = 50
local DEVICE_CHANGE_DELAY = 0.5
local DEVICE_ROWS = { Input = 6, Output = 7 }

local localPlayer = Players.LocalPlayer
while not localPlayer do
	Players.ChildAdded:Wait()
	localPlayer = Players.LocalPlayer
end
local localUserId = tostring(localPlayer.UserId)

local status = "Ended"
local localMuted = nil
local localTalking = false
local participants = {}
local levels = {}
local allMuted = false
local billboards = {}
local devices = {}

local function send(message)
	message.to = NAMESPACE
	GuiService:BroadcastNotification(HttpService:JSONEncode(message), NOTIFICATION_TYPE)
end

local function toggleMic()
	if status == "Failed" then
		send({ op = "rejoin" })
	elseif localMuted ~= nil then
		send({ op = "mute", muted = not localMuted })
	end
end

local function toggleMutePlayer(userId)
	local participant = participants[userId]
	if participant then
		send({ op = "mutePlayer", userId = userId, muted = not participant.isMutedLocally })
	end
end

local function voiceStateOf(userId)
	if userId == localUserId then
		if status == "Failed" then
			return VOICE_STATE.ERROR
		elseif status == "Joining" or localMuted == nil then
			return VOICE_STATE.CONNECTING
		elseif localMuted then
			return VOICE_STATE.MUTED
		end
		return localTalking and VOICE_STATE.TALKING or VOICE_STATE.INACTIVE
	end
	local participant = participants[userId]
	if not participant or status ~= "Joined" then
		return VOICE_STATE.HIDDEN
	elseif participant.isMutedLocally then
		return VOICE_STATE.LOCAL_MUTED
	elseif participant.isMuted then
		return VOICE_STATE.MUTED
	elseif participant.isSignalActive then
		return VOICE_STATE.TALKING
	end
	return VOICE_STATE.INACTIVE
end

local function getIcon(voiceState, level, folder)
	local name = "Error"
	if voiceState == VOICE_STATE.MUTED or voiceState == VOICE_STATE.LOCAL_MUTED then
		name = "Muted"
	elseif voiceState == VOICE_STATE.CONNECTING then
		name = "Connecting"
	elseif voiceState == VOICE_STATE.INACTIVE then
		name = "Unmuted0"
	elseif voiceState == VOICE_STATE.TALKING then
		name = "Unmuted" .. tostring(20 * math.floor(0.5 + 5 * math.min(1, math.max(0, level or 0))))
	end
	return "rbxasset://textures/ui/VoiceChat/" .. folder .. "/" .. name .. ".png"
end

spawn(function()
	local pictures = {}
	for _, folder in pairs({ "MicDark", "SpeakerDark", "MicLight" }) do
		for _, state in pairs({ VOICE_STATE.MUTED, VOICE_STATE.CONNECTING, VOICE_STATE.ERROR }) do
			table.insert(pictures, getIcon(state, 0, folder))
		end
		for level = 0, 5 do
			table.insert(pictures, getIcon(VOICE_STATE.TALKING, level / 5, folder))
		end
	end
	for _, picture in pairs(MuteStatusIcons) do
		table.insert(pictures, picture)
	end
	pcall(function() ContentProvider:PreloadAsync(pictures) end)
end)

local function spring(position, frequency)
	return { position = position, velocity = 0, goal = position, frequency = frequency }
end

local function stepSpring(s, dt)
	local w = 2 * math.pi * s.frequency
	local offset = s.position - s.goal
	local decay = math.exp(-w * dt)
	local slope = (s.velocity + offset * w) * dt
	s.position = s.goal + (offset + slope) * decay
	s.velocity = (s.velocity - slope * w) * decay
	return s.position
end

local billboardGui = Instance.new("ScreenGui")
billboardGui.Name = "VoiceChatBillboards"
billboardGui.ResetOnSpawn = false
billboardGui.Parent = CoreGui

local function createBillboard(userId)
	local isLocalPlayer = userId == localUserId
	local size = INSERT_SIZE + PADDING * 2

	local gui = Instance.new("BillboardGui")
	gui.Name = "BubbleChat_" .. userId
	gui.Active = true
	gui.Enabled = false
	gui.ResetOnSpawn = false
	gui.Size = UDim2.new(0, 500, 0, 200)
	gui.SizeOffset = Vector2.new(0, 0.5)
	gui.StudsOffset = isLocalPlayer and Vector3.new(0, 0, 2) or Vector3.new(0, 1, 0.1)

	local bubble = Instance.new("Frame")
	bubble.Name = "VoiceBubble"
	bubble.BackgroundTransparency = 1
	bubble.AnchorPoint = Vector2.new(0.5, 1)
	bubble.Size = UDim2.new(0, size, 0, size)
	bubble.Position = UDim2.new(0.5, 0, 1, -8)
	bubble.Parent = gui

	local scale = Instance.new("UIScale")
	scale.Parent = bubble

	local caret = Instance.new("ImageLabel")
	caret.Name = "Carat"
	caret.AnchorPoint = Vector2.new(0.5, 0)
	caret.BackgroundTransparency = 1
	caret.Position = UDim2.new(0.5, 0, 1, -1)
	caret.Size = UDim2.new(0, 12, 0, 8)
	caret.Image = "rbxasset://textures/ui/InGameChat/Caret.png"
	caret.ImageColor3 = BACKGROUND_COLOR
	caret.ImageTransparency = 1
	caret.Parent = bubble

	local frame = Instance.new("ImageLabel")
	frame.Name = "RoundedFrame"
	frame.AnchorPoint = Vector2.new(0.5, 0)
	frame.BackgroundTransparency = 1
	frame.ClipsDescendants = true
	frame.Image = "rbxasset://textures/ui/RoundedRect8px.png"
	frame.ImageColor3 = BACKGROUND_COLOR
	frame.ImageTransparency = 1
	frame.Position = UDim2.new(0.5, 0, 0, 0)
	frame.ScaleType = Enum.ScaleType.Slice
	frame.SliceCenter = Rect.new(8, 8, 8, 8)
	frame.SliceScale = 1.5
	frame.Size = UDim2.new(0, 0, 0, size)
	frame.Parent = bubble

	local indicator = Instance.new("ImageButton")
	indicator.Name = "Insert"
	indicator.AutoButtonColor = false
	indicator.BackgroundTransparency = 1
	indicator.BorderSizePixel = 0
	indicator.Position = UDim2.new(0, PADDING, 0, PADDING)
	indicator.Size = UDim2.new(0, INSERT_SIZE, 0, INSERT_SIZE)
	indicator.Parent = frame
	indicator.Activated:connect(function()
		if isLocalPlayer then
			toggleMic()
		else
			toggleMutePlayer(userId)
		end
	end)

	gui.Parent = billboardGui

	return {
		userId = userId,
		isLocalPlayer = isLocalPlayer,
		folder = isLocalPlayer and "MicDark" or "SpeakerDark",
		gui = gui,
		bubble = bubble,
		scale = scale,
		caret = caret,
		frame = frame,
		indicator = indicator,
		fullSize = size,
		width = spring(0, 2),
		transparency = spring(1, 2),
		offset = nil,
		shown = false,
		lastState = nil,
		changedAt = 0,
	}
end

local function removeBillboard(userId)
	local billboard = billboards[userId]
	if billboard then
		billboards[userId] = nil
		billboard.gui:Destroy()
	end
end

local function chatBubblesAbove(player)
	local playerGui = localPlayer:FindFirstChildOfClass("PlayerGui")
	local bubbleChat = playerGui and playerGui:FindFirstChild("BubbleChat")
	local character = player.Character
	if not bubbleChat or not character then
		return false
	end
	for _, child in pairs(bubbleChat:GetChildren()) do
		if child:IsA("BillboardGui") and child.Enabled and child.Adornee and child.Adornee:IsDescendantOf(character) then
			local frame = child:FindFirstChild("BillboardFrame")
			if frame then
				for _, item in pairs(frame:GetChildren()) do
					if item:IsA("GuiObject") and item.Visible then
						return true
					end
				end
			end
		end
	end
	return false
end

local function verticalOffset(character, root)
	local head = character:FindFirstChild("Head")
	local success, extents = pcall(function() return character:GetExtentsSize() end)
	if success and head then
		local top = head.Position.Y + head.Size.Y / 2
		local ok, centre = pcall(function() return character:GetModelCFrame() end)
		if ok then
			top = math.max(top, centre.p.Y + extents.Y / 2)
		end
		return top - root.Position.Y
	elseif success then
		return extents.Y / 2
	end
	return 0
end

local function updateBillboard(billboard, dt, now, camera)
	local gui = billboard.gui
	local player = Players:GetPlayerByUserId(tonumber(billboard.userId))
	local character = player and player.Character
	local root = character and character:FindFirstChild("HumanoidRootPart")
	local voiceState = voiceStateOf(billboard.userId)

	if voiceState ~= billboard.lastState then
		billboard.lastState = voiceState
		billboard.changedAt = now
	end

	local timedOut = not billboard.isLocalPlayer and voiceState ~= VOICE_STATE.TALKING and now - billboard.changedAt > TIMEOUT
	local visible = root ~= nil and voiceState ~= VOICE_STATE.HIDDEN and not timedOut
	local distance = 0
	if visible then
		distance = (camera.CFrame.p - root.Position).magnitude
		visible = distance < MAX_DISTANCE
	end

	if not visible then
		if billboard.shown then
			billboard.shown = false
			gui.Enabled = false
			billboard.width = spring(0, 2)
			billboard.transparency = spring(1, 2)
		end
		return
	end

	if not billboard.shown then
		billboard.shown = true
		gui.Enabled = true
		billboard.width.goal = billboard.fullSize
		billboard.transparency.goal = BACKGROUND_TRANSPARENCY
	end

	if gui.Adornee ~= root then
		gui.Adornee = root
		billboard.offset = nil
	end
	if not billboard.offset or now - billboard.offsetCheckedAt > 0.25 then
		billboard.offsetCheckedAt = now
		local offset = verticalOffset(character, root)
		if not billboard.offset then
			billboard.offset = spring(offset, 4)
		elseif math.abs(offset - billboard.offset.goal) > OFFSET_EPSILON then
			billboard.offset.goal = offset
		end
		billboard.raised = chatBubblesAbove(player)
	end
	gui.StudsOffsetWorldSpace = Vector3.new(0, stepSpring(billboard.offset, dt), 0)

	local width = math.floor(stepSpring(billboard.width, dt) + 0.5)
	local transparency = stepSpring(billboard.transparency, dt)
	billboard.scale.Scale = distance < MINIMIZE_DISTANCE and 1 or 0.75
	billboard.bubble.Position = UDim2.new(0.5, 0, 1, billboard.raised and -80 or -8)
	billboard.frame.Size = UDim2.new(0, width, 0, billboard.fullSize)
	billboard.frame.ImageTransparency = transparency
	billboard.caret.ImageTransparency = transparency
	billboard.indicator.ImageTransparency = voiceState == VOICE_STATE.LOCAL_MUTED and 0.5 or 0

	local image = getIcon(voiceState, levels[billboard.userId], billboard.folder)
	if billboard.image ~= image then
		billboard.image = image
		billboard.indicator.Image = image
	end
end

local function sendPositions(camera)
	local positions = {}
	local count = 0
	for userId in pairs(participants) do
		local player = Players:GetPlayerByUserId(tonumber(userId))
		local character = player and player.Character
		local part = character and (character:FindFirstChild("Head") or character:FindFirstChild("HumanoidRootPart"))
		if part then
			local relative = camera.CFrame:pointToObjectSpace(part.Position)
			positions[userId] = {
				math.floor(relative.X * 10 + 0.5) / 10,
				math.floor(relative.Y * 10 + 0.5) / 10,
				math.floor(relative.Z * 10 + 0.5) / 10,
			}
			count = count + 1
		end
	end
	if count > 0 then
		local volume = 1
		pcall(function() volume = UserSettings():GetService("UserGameSettings").MasterVolume end)
		send({ op = "positions", positions = positions, volume = volume })
	end
end

local utility = nil
local function getUtility()
	if not utility then
		utility = require(RobloxGui.Modules.Settings.Utility)
	end
	return utility
end

local function micImage()
	if localMuted == nil then
		return MuteStatusIcons.Loading
	end
	return localMuted and MuteStatusIcons.MicOff or MuteStatusIcons.MicOn
end

local function participantImage(participant)
	if participant.isMutedLocally then
		return MuteStatusIcons.MicDisabled
	elseif not participant.subscriptionCompleted then
		return MuteStatusIcons.Loading
	end
	return participant.isMuted and MuteStatusIcons.MicOff or MuteStatusIcons.MicOn
end

local function updatePlayerRow(row)
	local buttons = row:FindFirstChild("RightSideButtons")
	local player = Players:FindFirstChild(string.sub(row.Name, 12))
	if not buttons or not player then
		return
	end
	local userId = tostring(player.UserId)
	local participant = status == "Joined" and participants[userId] or nil
	local existing = buttons:FindFirstChild("MuteStatusButton")
	if not participant then
		if existing then
			existing:Destroy()
		end
		return
	end
	if not existing then
		local button, image = getUtility():MakeStyledImageButton(
			"MuteStatus",
			participantImage(participant),
			UDim2.new(0, 46, 0, 46),
			UDim2.new(0, 20, 0, 26),
			function()
				toggleMutePlayer(userId)
			end
		)
		button.Name = "MuteStatusButton"
		image.Name = "MuteStatusImageLabel"
		image.ZIndex = 3
		image.Position = image.Position + UDim2.new(0, 0, 0, 1)
		button.Parent = buttons
		return
	end
	local image = existing:FindFirstChild("MuteStatusImageLabel", true)
	if image then
		image.Image = participantImage(participant)
	end
end

local function updateMuteAll(page)
	local shown = status == "Joined" and next(participants) ~= nil
	local existing = page:FindFirstChild("MuteAllHolder")
	local invite = nil
	for _, child in pairs(page:GetChildren()) do
		if child:IsA("ImageButton") and child:FindFirstChild("TextLabel") and child:FindFirstChild("Icon") then
			invite = child
		end
	end
	if existing then
		existing.MuteAll.Visible = shown
		for _, child in pairs(existing:GetChildren()) do
			if child ~= existing.MuteAll and child:IsA("GuiObject") then
				child.Size = shown and UDim2.new(0.5, -10, 1, 0) or UDim2.new(1, 0, 1, 0)
			end
		end
		existing.MuteAll.TextLabel.Text = allMuted and "Unmute All" or "Mute All"
		return
	end
	if not shown or not invite then
		return
	end
	local holder = Instance.new("Frame")
	holder.Name = "MuteAllHolder"
	holder.BackgroundTransparency = 1
	holder.LayoutOrder = 1
	holder.Size = invite.Size
	local button = invite:Clone()
	button.Name = "MuteAll"
	button.AnchorPoint = Vector2.new(1, 0)
	button.Position = UDim2.new(1, 0, 0, 0)
	button.Size = UDim2.new(0.5, -10, 1, 0)
	button.TextLabel.Text = "Mute All"
	button.Icon.Image = MuteStatusIcons.MicOff
	button.Icon.ImageRectSize = Vector2.new(0, 0)
	button.Icon.ImageRectOffset = Vector2.new(0, 0)
	button.Icon.Size = UDim2.new(0, 20, 0, 26)
	button.Icon.Position = UDim2.new(0, 20, 0, 18)
	button.Parent = holder
	button.Activated:connect(function()
		allMuted = not allMuted
		send({ op = "muteAll", muted = allMuted })
	end)
	invite.Size = UDim2.new(0.5, -10, 1, 0)
	invite.Parent = holder
	holder.Parent = page
end

local function moveButton(bar, name, position)
	local button = bar:FindFirstChild(name .. "ButtonButton", true)
	if button then
		button.Position = position
		button.Size = UDim2.new(0, 235, 0, 70)
	end
end

local function updateBottomBar(bar)
	local button = bar:FindFirstChild("MuteButtonButton")
	if not button then
		local image
		button, image = getUtility():MakeStyledImageButton(
			"MuteButton",
			micImage(),
			UDim2.new(0, 70, 0, 70),
			UDim2.new(0, 28, 0, 36),
			toggleMic
		)
		button.Name = "MuteButtonButton"
		image.Name = "MuteButtonHint"
		image.ZIndex = 5
		button.Position = UDim2.new(0.5, 330, 0.5, -25)
		button.Parent = bar
		moveButton(bar, "LeaveGame", UDim2.new(0.5, -157.5, 0.5, -25))
		moveButton(bar, "ResetCharacter", UDim2.new(0.5, -400, 0.5, -25))
		moveButton(bar, "Resume", UDim2.new(0.5, 85, 0.5, -25))
		return
	end
	button:FindFirstChild("MuteButtonHint", true).Image = micImage()
end

local topbarButton = nil
local function updateTopbar(container)
	if not topbarButton then
		topbarButton = Instance.new("ImageButton")
		topbarButton.Name = "VoiceChat"
		topbarButton.Size = UDim2.new(0, TOPBAR_ITEM_WIDTH, 0, TOPBAR_THICKNESS)
		topbarButton.Image = ""
		topbarButton.AutoButtonColor = false
		topbarButton.BackgroundTransparency = 1
		local icon = Instance.new("ImageLabel")
		icon.Name = "VoiceChatIcon"
		icon.AnchorPoint = Vector2.new(0.5, 0.5)
		icon.Position = UDim2.new(0.5, 0, 0.5, 0)
		icon.Size = UDim2.new(0, 32, 0, 32)
		icon.BackgroundTransparency = 1
		icon.Parent = topbarButton
		topbarButton.MouseButton1Click:connect(toggleMic)
	end
	local right = 0
	for _, item in pairs(container:GetChildren()) do
		if item ~= topbarButton and item:IsA("GuiButton") and item.Visible and item.Position.X.Scale == 0 then
			right = math.max(right, item.Position.X.Offset + item.AbsoluteSize.X)
		end
	end
	topbarButton.Position = UDim2.new(0, right, 0, 0)
	topbarButton.VoiceChatIcon.Image = getIcon(voiceStateOf(localUserId), levels[localUserId], "MicLight")
	topbarButton.Parent = container
end

local deviceRows = {}
local movedRows = {}
local function createDeviceRow(settingsPage, deviceType, list)
	local row = { guid = list.guids[list.selected], list = list, invocations = 0 }
	for _, frame in pairs(settingsPage.Page:GetChildren()) do
		if frame:IsA("GuiObject") and frame.LayoutOrder >= DEVICE_ROWS.Input and frame.LayoutOrder < 99 and not movedRows[frame] then
			movedRows[frame] = true
			frame.LayoutOrder = frame.LayoutOrder + 2
		end
	end
	local frame, _, selector = getUtility():AddNewRow(settingsPage, deviceType .. " Device", "Selector", list.names, list.selected)
	movedRows[frame] = true
	frame.LayoutOrder = DEVICE_ROWS[deviceType]
	row.selector = selector
	selector.IndexChanged:connect(function(index)
		if row.updating or row.list.guids[index] == row.guid then
			return
		end
		row.invocations = row.invocations + 1
		local invocation = row.invocations
		wait(DEVICE_CHANGE_DELAY)
		if invocation == row.invocations and row.list.guids[index] then
			row.guid = row.list.guids[index]
			send({ op = "device", type = deviceType, guid = row.guid })
		end
	end)
	return row
end

local function updateDeviceRow(settingsPage, deviceType)
	local list = devices[deviceType]
	if not list then
		return
	end
	local row = deviceRows[deviceType]
	if not row then
		deviceRows[deviceType] = createDeviceRow(settingsPage, deviceType, list)
	elseif row.list ~= list then
		row.updating = true
		row.invocations = row.invocations + 1
		row.list = list
		row.guid = list.guids[list.selected]
		row.selector:UpdateOptions(list.names)
		row.selector.CurrentIndex = 0
		row.selector:SetSelectionIndex(list.selected)
		row.updating = false
	end
end

local menuParts = {}
local function findMenuPart(name)
	local part = menuParts[name]
	if part and part:IsDescendantOf(CoreGui) then
		return part
	end
	part = RobloxGui:FindFirstChild(name, true)
	menuParts[name] = part
	return part
end

local function updateMenu()
	if status == "Ended" then
		return
	end
	local topbar = findMenuPart("TopBarContainer")
	if topbar then
		updateTopbar(topbar)
	end
	local bar = findMenuPart("BottomButtonFrame")
	if bar then
		updateBottomBar(bar)
	end
	local clipper = findMenuPart("PageViewInnerFrame")
	if clipper then
		local settingsPage = require(RobloxGui.Modules.Settings.Pages.GameSettings)
		updateDeviceRow(settingsPage, "Input")
		updateDeviceRow(settingsPage, "Output")
	end
	local page = clipper and clipper:FindFirstChild("Players")
	if page then
		updateMuteAll(page)
		for _, child in pairs(page:GetChildren()) do
			if string.sub(child.Name, 1, 11) == "PlayerLabel" then
				updatePlayerRow(child)
			end
		end
	end
end

local function showPrompt(name)
	local prompt = PROMPTS[name]
	if prompt then
		pcall(function()
			StarterGui:SetCore("SendNotification", { Title = prompt[1], Text = prompt[2], Duration = 5 })
		end)
	end
end

local function onState(state)
	status = state.status
	localMuted = state.muted
	localTalking = state.talking == true
	participants = {}
	for userId, participant in pairs(state.participants) do
		if userId ~= localUserId then
			participants[userId] = participant
		end
	end
	for userId in pairs(billboards) do
		if userId ~= localUserId and not participants[userId] or status == "Ended" then
			removeBillboard(userId)
		end
	end
	if status ~= "Ended" then
		billboards[localUserId] = billboards[localUserId] or createBillboard(localUserId)
		for userId in pairs(participants) do
			billboards[userId] = billboards[userId] or createBillboard(userId)
		end
	end
end

NotificationService.RobloxEventReceived:connect(function(event)
	if event.namespace ~= NAMESPACE then
		return
	end
	local success, detail = pcall(function() return HttpService:JSONDecode(event.detail) end)
	if not success then
		return
	end
	if event.detailType == "State" then
		onState(detail)
	elseif event.detailType == "Levels" then
		levels = detail
	elseif event.detailType == "Devices" then
		devices = detail
	elseif event.detailType == "Prompt" then
		showPrompt(detail.name)
	end
end)

local listening = NotificationService.IsLuaHomePageEnabled

local lastPositions = 0
local lastMenu = 0
RunService.RenderStepped:connect(function(dt)
	local camera = workspace.CurrentCamera
	if status == "Ended" or not camera then
		return
	end
	local now = tick()
	for _, billboard in pairs(billboards) do
		updateBillboard(billboard, math.min(dt, 0.1), now, camera)
	end
	if status == "Joined" and now - lastPositions >= POSITION_INTERVAL then
		lastPositions = now
		sendPositions(camera)
	end
	if now - lastMenu >= MENU_INTERVAL then
		lastMenu = now
		updateMenu()
	end
end)

if not localPlayer.Character then
	localPlayer.CharacterAdded:wait()
end
send({ op = "ready" })
