local CoreGui = game:GetService("CoreGui")
local GuiService = game:GetService("GuiService")

local Modules = CoreGui.RobloxGui.Modules
local Roact = require(Modules.Common.Roact)
local Constants = require(Modules.LuaApp.Constants)
local NotificationType = require(Modules.LuaApp.Enum.NotificationType)
local TopBar = require(Modules.LuaApp.Components.TopBar)

local NativePage = Roact.PureComponent:extend("NativePage")

function NativePage:render()
	return Roact.createElement("ScreenGui", {
		Enabled = self.props.isVisible,
		ZIndexBehavior = Enum.ZIndexBehavior.Sibling,
	}, {
		Background = Roact.createElement("Frame", {
			Size = UDim2.new(1, 0, 1, 0),
			BackgroundColor3 = Constants.Color.GRAY4,
			BorderSizePixel = 0,
			ZIndex = 1,
		}),
		TopBar = Roact.createElement(TopBar, {
			showBuyRobux = true,
			showNotifications = true,
			showSearch = true,
			ZIndex = 2,
		}),
	})
end

function NativePage:show()
	if self.props.isVisible then
		GuiService:BroadcastNotification("Tab/" .. tostring(self.props.pageType), NotificationType.VIEW_SUB_PAGE_IN_MORE)
	else
		GuiService:BroadcastNotification(tostring(self.props.pageType), NotificationType.CLOSE_MODAL)
	end
end

function NativePage:didMount()
	self:show()
end

function NativePage:didUpdate(oldProps)
	if oldProps.isVisible ~= self.props.isVisible then
		self:show()
	end
end

function NativePage:willUnmount()
	GuiService:BroadcastNotification(tostring(self.props.pageType), NotificationType.CLOSE_MODAL)
end

do
	return NativePage
end
